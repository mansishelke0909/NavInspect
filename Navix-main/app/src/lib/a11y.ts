// Accessibility props for purely decorative elements (icons, background grids, animations).
//
// Web build. react-native-web 0.21 understands only the ARIA spelling (`aria-hidden`).
// The legacy React Native names (`accessibilityElementsHidden`, `importantForAccessibility`)
// are not translated: on a <View> they are silently dropped, and on react-native-svg's <Svg>
// they reach the DOM <svg> as unknown attributes and React warns about them.
// The native build (`a11y.native.ts`) keeps the iOS and Android props.
export const decorative = { "aria-hidden": true } as const;
