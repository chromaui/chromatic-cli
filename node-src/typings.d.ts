// The `?clack` Vite plugin (.storybook/clackCapture.ts) renders a `*.frames.ts` module in Node and
// emits a default-export object mapping each frame name to its captured ANSI string.
declare module '*?clack' {
  const frames: Record<string, string>;
  export default frames;
}
