// The camera for one picture, when look-at isn't already using it. Closed again right after (docs/architecture/vision-spec.md,
// section 2): asking for a picture doesn't turn look-at on.

/** Opens the front camera at a size where small faces are easier to find. Call `close` as soon as the picture is frozen. */
export async function openPictureCamera(): Promise<{ video: HTMLVideoElement; close(): void }> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  const close = () => {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    close();
    throw err;
  }
  return { video, close };
}
