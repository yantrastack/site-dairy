import type { ConfigContext, ExpoConfig } from "expo/config";
import firebase from "./firebase-files";

/** app.json, plus Firebase when its files are there. Run `expo prebuild` and build again after adding them. */
export default ({ config }: ConfigContext) => ({
  ...config,
  ios: { ...config.ios, ...(firebase.ios && { googleServicesFile: firebase.ios }) },
  android: { ...config.android, ...(firebase.android && { googleServicesFile: firebase.android }) },
  plugins: [...(config.plugins ?? []), ...(firebase.ios ? ["@react-native-firebase/app", ["expo-build-properties", { ios: { useFrameworks: "dynamic" } }]] : [])],
  extra: { ...config.extra, firebase: { ios: !!firebase.ios, android: !!firebase.android } },
}) as ExpoConfig;
