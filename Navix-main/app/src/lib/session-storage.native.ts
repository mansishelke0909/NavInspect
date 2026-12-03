// On Android and iOS, expo-sqlite provides a persistent localStorage for the session.
import "expo-sqlite/localStorage/install";

export const sessionStorage = globalThis.localStorage;
