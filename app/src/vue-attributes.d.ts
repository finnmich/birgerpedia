// Module file (see `export {}`), so `declare module 'vue'` augments Vue's
// types instead of replacing them.
export {};

// Vue's DOM attribute types have no `data-*` signature. vue-tsc's JSX-based
// codegen let dashed attributes through anyway; @vue/content-mapper (TS 7)
// type-checks them as object keys, so declare them explicitly.
declare module 'vue' {
  interface HTMLAttributes {
    [key: `data-${string}`]: unknown;
  }
}
