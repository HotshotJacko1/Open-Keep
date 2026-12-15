import { Capacitor } from "@capacitor/core";
import { Device } from "@capacitor/device";

/**
 * The device's languages, best first. On a phone the system is asked, because
 * iOS's WebView reports only languages the app's bundle declares.
 */
export async function deviceLanguages(): Promise<readonly string[]> {
  const fromBrowser = navigator.languages ?? [navigator.language];
  if (!Capacitor.isNativePlatform()) return fromBrowser;
  try {
    return [(await Device.getLanguageTag()).value, ...fromBrowser];
  } catch {
    return fromBrowser;
  }
}
