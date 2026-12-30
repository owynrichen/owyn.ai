/**
 * The most memory an onnxruntime instance may grow to. YuNet reaches 96 MB on the largest picture and Silero needs less;
 * one that hits the limit fails, it doesn't leave anything out.
 */
export const ORT_MAX_MB = 256;

const PAGES_PER_MB = 16;

/**
 * Makes onnxruntime ask for less address space. Even with one thread its loader wants shared memory with a maximum of 4 GB,
 * and Safari sets all of that aside at once: on an iPhone the second or third instance gets "RangeError: Out of memory".
 * Call it in a worker before the first session. It leaves unshared memory, such as MediaPipe's, alone.
 */
export function capSharedMemory(maxMb = ORT_MAX_MB): void {
  const most = maxMb * PAGES_PER_MB;
  const Real = WebAssembly.Memory;
  WebAssembly.Memory = class extends Real {
    constructor(d: WebAssembly.MemoryDescriptor) {
      super(d.shared && (d.maximum ?? 0) > most ? { ...d, maximum: most } : d);
    }
  };
}
