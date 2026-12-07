declare module 'pngjs' {
  export class PNG {
    constructor(options: { width: number; height: number })
    width: number
    height: number
    data: Uint8Array
    static sync: {
      read(data: Uint8Array): PNG
      write(image: PNG): Buffer
    }
  }
}
