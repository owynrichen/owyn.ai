import { createAvatar } from './avatar';
import { setupAudioControls } from './audio';
import { SessionClient } from './session';
import { SpeechPlayer } from './player';
import { MAX_INPUT_CHARS, type ServerMessage } from '../shared/protocol';

export function initApp(root: HTMLElement) {
  root.innerHTML = `
    <div class="app-grid">
      <div id="canvas-container" class="canvas"></div>
      <div class="panel">
        <div id="chat" class="chat">
          <textarea id="user-input" maxlength="${MAX_INPUT_CHARS}" placeholder="Ask Owyn something..."></textarea>
          <div class="controls">
            <button id="ask-btn" disabled>Ask</button>
            <button id="stop-btn" disabled>Stop</button>
            <button id="record-btn">Record</button>
          </div>
        </div>
        <div id="caption" class="caption" aria-live="polite"></div>
        <div id="log" class="log"></div>
      </div>
    </div>
  `;

  const avatar = createAvatar(document.getElementById('canvas-container')!);
  const askBtn = document.getElementById('ask-btn') as HTMLButtonElement;
  const stopBtn = document.getElementById('stop-btn') as HTMLButtonElement;
  const input = document.getElementById('user-input') as HTMLTextAreaElement;
  const caption = document.getElementById('caption')!;
  const log = document.getElementById('log')!;

  const player = new SpeechPlayer();
  avatar.onFrame(() => avatar.setVisemes(player.weights()));

  let busy = false;
  let connected = false;
  const refresh = () => {
    askBtn.disabled = !connected || busy;
    stopBtn.disabled = !busy && !player.playing;
  };
  setInterval(refresh, 250);

  const session = new SessionClient({
    onStatus(s) {
      connected = s === 'ready';
      if (s !== 'ready') busy = false;
      log.innerText = s === 'ready' ? '' : s === 'connecting' ? 'Connecting...' : 'Disconnected, reconnecting...';
      refresh();
    },
    onAudio: (pcm) => player.addAudio(pcm),
    onMessage(m: ServerMessage) {
      switch (m.type) {
        case 'reply.text.delta':
          caption.textContent += m.text;
          break;
        case 'reply.text.done':
          caption.textContent = m.text;
          break;
        case 'audio.start':
          player.begin(m.sampleRate);
          break;
        case 'visemes':
          player.addVisemes(m.items);
          break;
        case 'turn.end':
          busy = false;
          refresh();
          break;
        case 'error':
          log.innerText = m.message;
          if (m.code !== 'busy') busy = false;
          refresh();
          break;
      }
    },
  });

  function ask() {
    const text = input.value.trim().slice(0, MAX_INPUT_CHARS);
    if (!text || busy) return;
    player.unlock(); // within the click/keypress gesture
    player.stop();
    caption.textContent = '';
    log.innerText = '';
    if (session.send({ type: 'text.input', text })) {
      busy = true;
      input.value = '';
    }
    refresh();
  }

  askBtn.addEventListener('click', ask);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ask();
    }
  });
  stopBtn.addEventListener('click', () => {
    session.send({ type: 'interrupt' });
    player.stop();
  });

  setupAudioControls({ onNotice: (t) => (log.innerText = t) });
}
