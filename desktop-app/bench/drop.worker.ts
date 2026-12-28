let tiny: ArrayBuffer | null = null

async function encodeTiny(): Promise<ArrayBuffer> {
  return await new Promise((resolve, reject) => {
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new ArrayBuffer(chunk.byteLength)
        chunk.copyTo(data)
        resolve(data)
      },
      error: reject
    })
    encoder.configure({
      codec: 'avc1.42001f',
      width: 64,
      height: 64,
      bitrate: 100_000,
      framerate: 30,
      hardwareAcceleration: 'prefer-software',
      latencyMode: 'realtime',
      avc: { format: 'annexb' }
    } as VideoEncoderConfig)
    const canvas = new OffscreenCanvas(64, 64)
    canvas.getContext('2d')?.fillRect(0, 0, 64, 64)
    const frame = new VideoFrame(canvas, { timestamp: 0 })
    encoder.encode(frame, { keyFrame: true })
    frame.close()
    void encoder.flush()
  })
}

const ready = encodeTiny().then((data) => {
  tiny = data
})

;(self as unknown as { onrtctransform: unknown }).onrtctransform = async (event: {
  transformer: { readable: ReadableStream<{ data: ArrayBuffer }>; writable: WritableStream<unknown> }
}) => {
  await ready
  const { readable, writable } = event.transformer
  void readable
    .pipeThrough(
      new TransformStream({
        transform(frame, controller) {
          if (tiny) frame.data = tiny.slice(0)
          controller.enqueue(frame)
        }
      })
    )
    .pipeTo(writable)
}
