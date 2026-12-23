// The parts of Firebase the app uses. `npm run build:vendor` bundles this into vendor/firebase.js,
// written so that old Android System WebViews can run it.
export { initializeApp } from "firebase/app";
export { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword, signInAnonymously, signOut } from "firebase/auth";
export {
  getFirestore, initializeFirestore, persistentLocalCache, connectFirestoreEmulator, terminate,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, increment, Timestamp, query, orderBy, limit,
} from "firebase/firestore";
