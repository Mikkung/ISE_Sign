const nativeFetch = globalThis.fetch;
const preview = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (preview) {
  globalThis.fetch = (input, init) => {
    const url = URL.parse(input instanceof Request ? input.url : input);
    if (url?.origin === preview && /^\/(auth|rest|storage)\/v1\//.test(url.pathname)) {
      const local = 'http://127.0.0.1:57321' + url.pathname + url.search;
      return nativeFetch(input instanceof Request ? new Request(local, input) : local, init);
    }
    return nativeFetch(input, init);
  };
}
