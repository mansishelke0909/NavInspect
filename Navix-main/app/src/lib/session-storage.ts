// On the web dashboard the browser's own localStorage keeps the session.
export const sessionStorage = typeof window !== "undefined" ? window.localStorage : undefined;
