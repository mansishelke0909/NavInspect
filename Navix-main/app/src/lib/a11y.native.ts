// Accessibility props for purely decorative elements (icons, background grids, animations).
//
// iOS and Android build. Props are passed straight to the native view, including
// react-native-svg's native <Svg>, which does not map `aria-hidden` the way <View> does,
// so the platform props are used here:
//   iOS     – accessibilityElementsHidden hides the element and its children from VoiceOver.
//   Android – "no-hide-descendants" hides the element and its children from TalkBack.
// The web build (`a11y.ts`) uses `aria-hidden` instead.
export const decorative = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;
