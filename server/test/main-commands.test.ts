// main.ts: voice commands from config/commands.json (camera on and off, "what can you do?").
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '../../shared/protocol.ts';
import { COMMAND_LINES } from '../../shared/command-registry.ts';
import { createFakes, startServer, type Client, type TestServer } from './harness/main-server.ts';

let s: TestServer;
afterEach(() => s.stop());

const DEVICE = { device: { camera: true } };
const command = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'ui.command' ? [m.command] : []));
const said = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'reply.text.done' ? [m.text] : []))[0];
const state = (c: Client, on: boolean, granted: boolean) => c.send({ type: 'camera.state', on, granted });

describe('voice commands', () => {
  it('turns the camera on and off with a fixed line, without the LLM, and logs only the id', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session(DEVICE);
    let got = await c.turn('Turn on your camera, please');
    expect(command(got)).toEqual(['camera_on']);
    expect(said(got)).toBe(COMMAND_LINES.cameraTap);
    expect(fakes.spoken.join(' ')).toContain('Allow camera');
    state(c, false, true);
    expect(said(await c.turn('can you see me'))).toBe(COMMAND_LINES.cameraStarting);
    state(c, true, true);
    got = await c.turn('can you see me?');
    expect(command(got)).toEqual([]);
    expect(said(got)).toBe(COMMAND_LINES.cameraAlreadyOn);
    got = await c.turn('stop looking');
    expect(command(got)).toEqual(['camera_off']);
    expect(said(got)).toBe(COMMAND_LINES.cameraStopped);
    state(c, false, true);
    expect(said(await c.turn('turn off the camera'))).toBe(COMMAND_LINES.cameraAlreadyOff);
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('command camera_off');
    expect(s.logs.join('\n')).not.toContain('stop looking');
  });

  it('works by voice too', async () => {
    const fakes = createFakes();
    fakes.transcribe = async () => 'Owyn, turn on your camera.';
    s = await startServer({}, fakes);
    const c = await s.session(DEVICE);
    c.audio(1);
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(command(c.messages)).toEqual(['camera_on']);
    expect(fakes.llmCalls).toHaveLength(0);
  });

  it('tells the reply LLM exactly which commands work here', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    await (await s.session(DEVICE)).turn('What can you do?');
    await (await s.session()).turn('What commands do you know?');
    const system = fakes.llmCalls.map((m) => m[0]!.content);
    expect(system[0]).toContain('turn on your camera');
    expect(system[0]).toContain('show controls');
    expect(system[0]).not.toContain('what do you see');
    expect(system[1]).not.toContain('camera');
    expect(system[1]).toContain('show controls');
  });

  it('sends no camera command to a client that did not say it has one', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const got = await (await s.session()).turn('turn on your camera');
    expect(command(got)).toEqual([]);
    expect(fakes.llmCalls).toHaveLength(1);
  });

  it('asks for eye contact, then says how the calibration went, once', async () => {
    const fakes = createFakes();
    s = await startServer({ TURNS_PER_MINUTE: '30' }, fakes);
    const c = await s.session({ device: { camera: true, calibrate: true } });
    c.send({ type: 'calibration.result', result: 'ok' }); // never asked: ignored
    let got = await c.turn('look at me');
    expect(command(got)).toEqual(['eye_contact']);
    expect(said(got)).toBe(COMMAND_LINES.calibrateTap);
    state(c, true, true);
    expect(said(await c.turn('make eye contact'))).toBe(COMMAND_LINES.calibrateLook);
    const from = c.messages.length;
    c.send({ type: 'calibration.result', result: 'ok' });
    await c.next('turn.end');
    expect(said(c.messages.slice(from))).toBe(COMMAND_LINES.calibrate_ok);
    c.send({ type: 'calibration.result', result: 'ok' });
    c.send({ type: 'calibration.result', result: 'nonsense' } as never);
    await c.turn('look me in the eyes');
    for (const r of ['no_face', 'unsteady', 'kept'] as const) {
      c.send({ type: 'calibration.result', result: r });
      await c.next('turn.end');
      expect(fakes.spoken.at(-1)).toBeTruthy();
      await c.turn('look at me');
    }
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('calibration unsteady');
  });

  it('with looking on, "look at me" is eye contact and "take a look" asks for a picture', async () => {
    const fakes = createFakes();
    s = await startServer({ CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't', VISION: 'on' }, fakes);
    const c = await s.session({ device: { camera: true, calibrate: true }, vision: true });
    state(c, true, true);
    expect(command(await c.turn('look at me'))).toEqual(['eye_contact']);
    expect((await c.turn('take a look')).map((m) => m.type)).toContain('vision.request');
    await c.turn('what can you do');
    expect(fakes.llmCalls.at(-1)![0]!.content).toContain('what do you see');
  });
});
