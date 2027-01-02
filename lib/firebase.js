import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyA8c2BN56WPt_-SITD5fcWXj_aVFBzVgD0",
  authDomain: "takareward-bd.firebaseapp.com",
  projectId: "takareward-bd",
  storageBucket: "takareward-bd.firebasestorage.app",
  messagingSenderId: "758114778553",
  appId: "1:758114778553:web:b74a86ad3706adce834a68",
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();
export const MASTER_ADMIN_EMAIL = "marufbro360x@gmail.com";
