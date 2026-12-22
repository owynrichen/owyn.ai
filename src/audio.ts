// Microphone recording. Voice input (STT over the session protocol) arrives in Phase 2; until then the Record button
// only says so. The recorder below is kept for that work and is not wired to any endpoint.

type ControlsOptions = {
  onNotice?: (text: string) => void;
};

export const VOICE_INPUT_ENABLED = false;

/** Wires the Record button. Call once. */
export function setupAudioControls(opts: ControlsOptions) {
  const recordBtn = document.getElementById('record-btn') as HTMLButtonElement;

  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];

  async function startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      // Phase 2: stream PCM over the session instead of collecting a blob
      void new Blob(chunks, { type: 'audio/webm' });
    };
    recorder.start();
    recordBtn.innerText = 'Stop';
  }

  function stopRecording() {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recordBtn.innerText = 'Record';
  }

  recordBtn.addEventListener('click', () => {
    if (!VOICE_INPUT_ENABLED) {
      opts.onNotice?.('Voice input is coming soon. Type your question for now.');
      return;
    }
    if (!recorder || recorder.state === 'inactive') void startRecording();
    else stopRecording();
  });
}
