const firebase = require("./firebase-files");

// iPhones need Firebase's SDK to get a Firebase token. Android gets one from expo-notifications, and without the iOS file there is nothing to start.
const platforms = { android: null, ...(!firebase.ios && { ios: null }) };
module.exports = { dependencies: { "@react-native-firebase/app": { platforms }, "@react-native-firebase/messaging": { platforms } } };
