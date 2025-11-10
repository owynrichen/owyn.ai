import { createAvatar } from './avatar';
import { setupAudioControls } from './audio';

export function initApp(root: HTMLElement) {
  root.innerHTML = `
    <div class="app-grid">
      <div id="canvas-container" class="canvas"></div>
      <div class="panel">
        <div id="chat" class="chat">
          <textarea id="user-input" placeholder="Type something or record audio..."></textarea>
          <div class="controls">
            <button id="speak-btn">Speak (TTS)</button>
            <button id="record-btn">Record</button>
          </div>
        </div>
        <div id="log" class="log"></div>
      </div>
    </div>
  `;

  const canvasContainer = document.getElementById('canvas-container')!;
  const avatar = createAvatar(canvasContainer);

  const speakBtn = document.getElementById('speak-btn') as HTMLButtonElement;
  const input = document.getElementById('user-input') as HTMLTextAreaElement;
  const log = document.getElementById('log')!;

  speakBtn.addEventListener('click', async () => {
    const text = input.value || 'Hello, I am Owyn (prototype).';
    log.innerText = 'Speaking: ' + text;
    // speak locally and drive viseme heuristic
    setupAudioControls({
      onViseme: (v) => avatar.setMouth(v),
    }).speakText(text);
  });

  // record button wiring delegated to audio module
  setupAudioControls({ onViseme: (v) => avatar.setMouth(v) });
}
