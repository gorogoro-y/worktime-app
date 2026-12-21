/**
 * Firebase Authentication（Googleログイン）+ Firestore 永続化ラッパー
 * ビルド不要の公式 ES Modules CDN を使用。
 * firebaseConfig が未設定の場合はローカルモードとして安全にフォールバックする。
 */
import { ALLOWED_EMAIL, firebaseConfig } from './firebase-config.js';

const FB_VER = '11.6.0';
let fb = null; // { auth, db, signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged, doc, getDoc, setDoc }

export function isFirebaseConfigured() {
  return Boolean(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId);
}

export function getAllowedEmail() {
  return ALLOWED_EMAIL;
}

export async function initFirebase() {
  if (!isFirebaseConfigured()) return null;
  if (fb) return fb;

  const [appMod, authMod, fsMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-firestore.js`),
  ]);

  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  const db = fsMod.getFirestore(app);

  fb = {
    auth,
    db,
    GoogleAuthProvider: authMod.GoogleAuthProvider,
    signInWithPopup: authMod.signInWithPopup,
    signOut: authMod.signOut,
    onAuthStateChanged: authMod.onAuthStateChanged,
    doc: fsMod.doc,
    getDoc: fsMod.getDoc,
    setDoc: fsMod.setDoc,
  };
  return fb;
}

export async function subscribeAuth(callback) {
  const ctx = await initFirebase();
  if (!ctx) {
    callback({ mode: 'local', user: null, error: null });
    return () => {};
  }
  return ctx.onAuthStateChanged(ctx.auth, async (user) => {
    if (!user) {
      callback({ mode: 'firebase', user: null, error: null });
      return;
    }
    if (user.email !== ALLOWED_EMAIL) {
      await ctx.signOut(ctx.auth);
      callback({
        mode: 'firebase',
        user: null,
        error: `このアカウント（${user.email}）はアクセスが許可されていません。${ALLOWED_EMAIL} でログインしてください。`,
      });
      return;
    }
    callback({ mode: 'firebase', user, error: null });
  });
}

export async function loginWithGoogle() {
  const ctx = await initFirebase();
  if (!ctx) return;
  const provider = new ctx.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account', login_hint: ALLOWED_EMAIL });
  await ctx.signInWithPopup(ctx.auth, provider);
}

export async function logoutGoogle() {
  const ctx = await initFirebase();
  if (!ctx) return;
  await ctx.signOut(ctx.auth);
}

export async function loadCloudDocument(collectionName, docId) {
  const ctx = await initFirebase();
  if (!ctx) return null;
  const ref = ctx.doc(ctx.db, collectionName, docId);
  const snap = await ctx.getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function saveCloudDocument(collectionName, docId, data) {
  const ctx = await initFirebase();
  if (!ctx) return;
  const ref = ctx.doc(ctx.db, collectionName, docId);
  await ctx.setDoc(ref, { ...data, updatedAt: new Date().toISOString() }, { merge: false });
}
