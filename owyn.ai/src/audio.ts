type ControlsOptions = {
  onViseme?: (value: number) => void;
};

export function setupAudioControls(opts: ControlsOptions) {
  const recordBtn = document.getElementById('record-btn') as HTMLButtonElement;
  const input = document.getElementById('user-input') as HTMLTextAreaElement;

  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];

  async function startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      const blob = new Blob(chunks, { type: 'audio/webm' });
      // send to /api/transcribe (stub in worker)
      try {
        const fd = new FormData();
        fd.append('audio', blob, 'rec.webm');
        const res = await fetch('/api/transcribe', { method: 'POST', body: fd });
        const json = await res.json();
        input.value = json.text || '(no transcript)';
      } catch (err) {
        console.error('transcribe error', err);
      }
    };
    recorder.start();
    recordBtn.innerText = 'Stop';
  }

  function stopRecording() {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recordBtn.innerText = 'Record';
  }

  recordBtn.addEventListener('click', () => {
    if (!recorder || recorder.state === 'inactive') startRecording();
    else stopRecording();
  });

  function speakText(text: string) {
    // Simple client-side TTS with heuristic viseme timeline
    const synth = window.speechSynthesis;
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.0;
    utter.onstart = () => {
      // naive viseme timeline based on characters
      const chars = text.replace(/\s+/g, '');
      let i = 0;
      const tick = () => {
        if (!synth.speaking) {
          opts.onViseme?.(0);
          return;
        }
        const c = chars[i] || 'a';
        const vowel = /[aeiouAEIOU]/.test(c);
        opts.onViseme?.(vowel ? 1 : 0.15);
        i = (i + 1) % chars.length;
        setTimeout(tick, 80);
      };
      tick();
    };
    utter.onend = () => opts.onViseme?.(0);
    synth.speak(utter);
  }

  return { speakText };
}
