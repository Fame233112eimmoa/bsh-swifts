/**
 * Firebase initialization
 * -----------------------
 * Uses the Firebase Web SDK 10.x (modular) from the gstatic CDN.
 * Every Firebase import in this project uses the same version (FIREBASE_VERSION).
 * Web API keys are safe to ship in client code: access is controlled by
 * firestore.rules and the Authorized domains list in Firebase Authentication.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

export const FIREBASE_VERSION = "10.14.1";

const firebaseConfig = {
  apiKey: "AIzaSyB6Y5EmB7SB_x3uWOR6xlRpLh4WRABymh8",
  authDomain: "ash-swifts-bfaec.firebaseapp.com",
  projectId: "ash-swifts-bfaec",
  storageBucket: "ash-swifts-bfaec.firebasestorage.app",
  messagingSenderId: "59675083094",
  appId: "1:59675083094:web:cbe06f7e04c7835a0b16f7",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
