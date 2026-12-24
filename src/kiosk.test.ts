import { describe, expect, it } from 'vitest';
import { kioskAgentFrom, parseAction } from './kiosk';

describe('kiosk hook', () => {
  it('is off without ?kiosk=1', () => {
    expect(kioskAgentFrom(new URLSearchParams(''))).toBeNull();
    expect(kioskAgentFrom(new URLSearchParams('kiosk=0'))).toBeNull();
  });
  it('only ever targets loopback', () => {
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1'))).toBe('http://127.0.0.1:9333');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=9400'))).toBe('http://127.0.0.1:9400');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=evil.example'))).toBe('http://127.0.0.1:9333');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=80'))).toBe('http://127.0.0.1:9333');
  });
  it('parses agent actions defensively', () => {
    expect(parseAction({ action: 'reload' })).toBe('reload');
    expect(parseAction({ action: 'closed' })).toBe('closed');
    expect(parseAction({ action: 'javascript:alert(1)' })).toBe('none');
    expect(parseAction(null)).toBe('none');
  });
});
