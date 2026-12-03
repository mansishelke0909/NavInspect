// A light vibration that confirms an action on phones: success when it went through, a double buzz when it failed.
import * as Haptics from "expo-haptics";

export function feelDone(ok: boolean) {
  Haptics.notificationAsync(ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => {});
}

export function feelTick() {
  Haptics.selectionAsync().catch(() => {});
}
