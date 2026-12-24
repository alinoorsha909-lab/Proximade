import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore, collection, doc, setDoc, addDoc, deleteDoc, getDoc,
  onSnapshot, query, orderBy, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBTRW-oesv1Mz0HRhrmvffBEvStEGARAVQ",
  authDomain: "proximade.firebaseapp.com",
  projectId: "proximade",
  storageBucket: "proximade.firebasestorage.app",
  messagingSenderId: "360691738000",
  appId: "1:360691738000:web:3f8808082107f9adc53f15",
  measurementId: "G-GYDNJCXXEV"
};

const LEVEL_TARGETS = [0, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240];
const SECRET_REWARDS = {
  publish: 2,
  firstComment: 2,
  share: 5,
  firstFollow: 3,
  watch20: 5,
  watch40: 10
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
const watchedMarks = new Map();
const commentedVideos = new Set();
const followedCreators = new Set();
const likeBusy = new Set();
const followBusy = new Set();

function computeLevel(points) {
  let lv = 1;
  for (let i = 1; i < LEVEL_TARGETS.length; i++) {
    if (points >= LEVEL_TARGETS[i]) lv = i + 1;
  }
  return Math.min(lv, 10);
}

function renderLevelUI(points = 0) {
  const lv = computeLevel(points);
  const levelText = document.getElementById("levelText");
  const levelBar = document.getElementById("levelBar");

  if (lv >= 10) {
    levelText.textContent = "Lv.10 · সর্বোচ্চ লেভেল";
    levelBar.style.width = "100%";
    return;
  }
  const prevTarget = LEVEL_TARGETS[lv - 1] || 0;
  const nextTarget = LEVEL_TARGETS[lv];
  const remaining = Math.max(0, nextTarget - points);
  const pct = Math.max(0, Math.min(100, ((points - prevTarget) / (nextTarget - prevTarget)) * 100));

  levelText.textContent = `Lv.${lv} · Lv.${lv + 1}-এ আর ${remaining}`;
  levelBar.style.width = `${pct}%`;
}

async function grantHiddenPoints(delta) {
  if (!currentUser || !delta) return;
  const userRef = doc(db, "users", currentUser.uid);
  await setDoc(userRef, {
    points: increment(delta),
    updatedAt: serverTimestamp()
  }, { merge: true });
}

function watchUserProgress(uid) {
  const userRef = doc(db, "users", uid);
  onSnapshot(userRef, (snap) => {
    const pts = snap.exists() ? (snap.data().points || 0) : 0;
    renderLevelUI(pts);
  });
}

document.getElementById("publishForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const input = document.getElementById("videoUrlInput");
  const url = input.value.trim();
  if (!url) return;

  await addDoc(collection(db, "videos"), {
    authorId: currentUser.uid,
    videoUrl: url,
    likesCount: 0,
    sharesCount: 0,
    createdAt: serverTimestamp()
  });
  await grantHiddenPoints(SECRET_REWARDS.publish);
  input.value = "";
});

function listenFeed() {
  const feedEl = document.getElementById("feed");
  const q = query(collection(db, "videos"), orderBy("createdAt", "desc"));

  onSnapshot(q, (snapshot) => {
    feedEl.innerHTML = "";
    snapshot.forEach((docSnap) => {
      const vid = docSnap.id;
      const data = docSnap.data();
      const card = document.createElement("article");
      card.className = "card";

      const video = document.createElement("video");
      video.src = data.videoUrl;
      video.controls = true;
      video.playsInline = true;

      let maxSec = 0;
      video.addEventListener("timeupdate", async () => {
        if (!currentUser || video.currentTime <= maxSec) return;
        maxSec = video.currentTime;
        const key = `${vid}_${currentUser.uid}`;
        const mark = watchedMarks.get(key) || { w20: false, w40: false };

        if (maxSec >= 20 && !mark.w20) {
          mark.w20 = true;
          watchedMarks.set(key, mark);
          await setDoc(doc(db, "videos", vid, "engagements", currentUser.uid), {
            userId: currentUser.uid,
            watch20: true,
            updatedAt: serverTimestamp()
          }, { merge: true });
          await grantHiddenPoints(SECRET_REWARDS.watch20);
        }
        if (maxSec >= 40 && !mark.w40) {
          mark.w40 = true;
          watchedMarks.set(key, mark);
          await setDoc(doc(db, "videos", vid, "engagements", currentUser.uid), {
            userId: currentUser.uid,
            watch40: true,
            updatedAt: serverTimestamp()
          }, { merge: true });
          await grantHiddenPoints(SECRET_REWARDS.watch40);
        }
      });

      const meta = document.createElement("div");
      meta.className = "meta";
      meta.innerHTML = `<span>ক্রিয়েটর: ${data.authorId.slice(0, 6)}...</span>`;

      const followBtn = document.createElement("button");
      followBtn.className = "secondary";
      followBtn.textContent = "ফলো";

      const creatorRef = doc(db, "users", data.authorId);
      const followDocId = currentUser ? `${currentUser.uid}_${data.authorId}` : null;
      const fRef = followDocId ? doc(db, "follows", followDocId) : null;

      if (currentUser && currentUser.uid === data.authorId) {
        followBtn.disabled = true;
        followBtn.textContent = "নিজের ভিডিও";
      } else if (fRef) {
        getDoc(fRef).then((fSnap) => {
          if (fSnap.exists()) {
            followBtn.textContent = "ফলোয়িং";
            followBtn.classList.add("active");
            followedCreators.add(data.authorId);
          }
        }).catch(() => {});
      }

      followBtn.addEventListener("click", async () => {
        if (!currentUser || !fRef || currentUser.uid === data.authorId) return;
        const lockKey = `${currentUser.uid}_${data.authorId}`;
        if (followBusy.has(lockKey)) return;
        followBusy.add(lockKey);
        followBtn.disabled = true;

        try {
          const fSnap = await getDoc(fRef);
          if (fSnap.exists()) {
            await deleteDoc(fRef);

            const cSnap = await getDoc(creatorRef);
            const latestCount = cSnap.exists() ? Math.max(0, Number(cSnap.data().followersCount) || 0) : 0;
            await setDoc(creatorRef, {
              followersCount: Math.max(0, latestCount - 1),
              updatedAt: serverTimestamp()
            }, { merge: true });

            followBtn.textContent = "ফলো";
            followBtn.classList.remove("active");
          } else {
            await setDoc(fRef, {
              followerId: currentUser.uid,
              followingId: data.authorId,
              createdAt: serverTimestamp()
            });

            await setDoc(creatorRef, {
              followersCount: increment(1),
              updatedAt: serverTimestamp()
            }, { merge: true });

            followBtn.textContent = "ফলোয়িং";
            followBtn.classList.add("active");

            if (!followedCreators.has(data.authorId)) {
              followedCreators.add(data.authorId);
              await grantHiddenPoints(SECRET_REWARDS.firstFollow);
            }
          }
        } finally {
          followBusy.delete(lockKey);
          followBtn.disabled = false;
        }
      });
      meta.appendChild(followBtn);

      const actions = document.createElement("div");
      actions.className = "actions";

      const likeBtn = document.createElement("button");
      likeBtn.className = "secondary";
      let isLiked = false;
      let currentLikesCount = Math.max(0, Number(data.likesCount) || 0);
      likeBtn.textContent = `লাইক (${currentLikesCount})`;

      const engRef = currentUser ? doc(db, "videos", vid, "engagements", currentUser.uid) : null;
      if (engRef) {
        getDoc(engRef).then((engSnap) => {
          if (engSnap.exists() && engSnap.data().liked === true) {
            isLiked = true;
            likeBtn.classList.add("active");
            likeBtn.textContent = `লাইক করা হয়েছে (${currentLikesCount})`;
          }
        }).catch(() => {});
      }

      likeBtn.addEventListener("click", async () => {
        if (!currentUser || !engRef) return;
        const lockKey = `${vid}_${currentUser.uid}`;
        if (likeBusy.has(lockKey)) return;
        likeBusy.add(lockKey);
        likeBtn.disabled = true;

        try {
          const videoRef = doc(db, "videos", vid);
          const engSnap = await getDoc(engRef);
          const alreadyLiked = engSnap.exists() && engSnap.data().liked === true;

          if (alreadyLiked) {
            await setDoc(engRef, {
              userId: currentUser.uid,
              liked: false,
              updatedAt: serverTimestamp()
            }, { merge: true });

            const vSnap = await getDoc(videoRef);
            const latestCount = vSnap.exists() ? Math.max(0, Number(vSnap.data().likesCount) || 0) : currentLikesCount;
            const nextCount = Math.max(0, latestCount - 1);
            await setDoc(videoRef, { likesCount: nextCount }, { merge: true });

            isLiked = false;
            currentLikesCount = nextCount;
            likeBtn.classList.remove("active");
            likeBtn.textContent = `লাইক (${currentLikesCount})`;
          } else {
            await setDoc(engRef, {
              userId: currentUser.uid,
              liked: true,
              updatedAt: serverTimestamp()
            }, { merge: true });

            await setDoc(videoRef, {
              likesCount: increment(1)
            }, { merge: true });

            isLiked = true;
            currentLikesCount += 1;
            likeBtn.classList.add("active");
            likeBtn.textContent = `লাইক করা হয়েছে (${currentLikesCount})`;
          }
        } finally {
          likeBusy.delete(lockKey);
          likeBtn.disabled = false;
        }
      });

      const shareBtn = document.createElement("button");
      shareBtn.className = "secondary";
      shareBtn.textContent = `শেয়ার (${data.sharesCount || 0})`;
      shareBtn.addEventListener("click", async () => {
        if (!currentUser) return;
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(data.videoUrl).catch(() => {});
        }
        await setDoc(doc(db, "videos", vid), { sharesCount: increment(1) }, { merge: true });
        await grantHiddenPoints(SECRET_REWARDS.share);
      });

      actions.append(likeBtn, shareBtn);

      const commentForm = document.createElement("form");
      commentForm.className = "publish-row";
      commentForm.style.marginTop = "10px";
      commentForm.innerHTML = `<input type="text" placeholder="কমেন্ট লিখুন..." required /><button type="submit">দিন</button>`;

      const commentsList = document.createElement("div");
      commentsList.className = "comments";

      commentForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!currentUser) return;
        const cInput = commentForm.querySelector("input");
        const text = cInput.value.trim();
        if (!text) return;

        await addDoc(collection(db, "videos", vid, "comments"), {
          authorId: currentUser.uid,
          text,
          createdAt: serverTimestamp()
        });
        cInput.value = "";
        if (!commentedVideos.has(vid)) {
          commentedVideos.add(vid);
          await grantHiddenPoints(SECRET_REWARDS.firstComment);
        }
      });

      onSnapshot(collection(db, "videos", vid, "comments"), (cSnap) => {
        commentsList.innerHTML = "";
        cSnap.forEach((c) => {
          const item = document.createElement("div");
          item.textContent = c.data().text;
          commentsList.appendChild(item);
        });
      });

      card.append(video, meta, actions, commentForm, commentsList);
      feedEl.appendChild(card);
    });
  });
}

onAuthStateChanged(auth, async (user) => {
  if (user) {
    currentUser = user;
    await setDoc(doc(db, "users", user.uid), { lastActiveAt: serverTimestamp() }, { merge: true });
    watchUserProgress(user.uid);
    listenFeed();
  } else {
    await signInAnonymously(auth);
  }
});
