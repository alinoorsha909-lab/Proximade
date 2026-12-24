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

const LEVEL_TARGETS = [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200];
const INITIAL_WELCOME_POINTS = 100;

const SECRET_REWARDS = {
  publish: 2,
  firstComment: 2,
  share: 5,
  firstFollow: 3,
  watch20: 4,
  watch40: 8
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
const watchedMarks = new Map();
const commentedVideos = new Set();
const followedCreators = new Set();
const sharedVideos = new Set();
const likeBusy = new Set();
const followBusy = new Set();
const shareBusy = new Set();

function computeLevel(points) {
  let lv = 1;
  for (let i = 0; i < LEVEL_TARGETS.length; i++) {
    if (points >= LEVEL_TARGETS[i]) lv = i + 1;
  }
  return Math.min(lv, 10);
}

function renderLevelUI(points = INITIAL_WELCOME_POINTS) {
  const safePoints = Math.max(INITIAL_WELCOME_POINTS, Number(points) || 0);
  const lv = computeLevel(safePoints);
  const levelText = document.getElementById("levelText");
  const levelBar = document.getElementById("levelBar");

  if (!levelText || !levelBar) return;

  if (lv >= 10) {
    levelText.textContent = "Lv.10 · সর্বোচ্চ লেভেল";
    levelBar.style.width = "100%";
    return;
  }

  const nextTarget = Math.max(LEVEL_TARGETS[lv] || safePoints * 2, safePoints * 2);
  const remaining = Math.max(0, nextTarget - safePoints);
  const pct = Math.max(0, Math.min(100, (safePoints / nextTarget) * 100));

  levelText.textContent = `Lv.${lv} · Lv.${lv + 1}-এ আর ${remaining}`;
  levelBar.style.width = `${pct}%`;
}

async function ensureWelcomeAccount(uid) {
  const userRef = doc(db, "users", uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    await setDoc(userRef, {
      points: INITIAL_WELCOME_POINTS,
      followersCount: 0,
      welcomeBonusGranted: true,
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp()
    }, { merge: true });
    return INITIAL_WELCOME_POINTS;
  }

  const data = snap.data();
  const currentPts = Number(data.points) || 0;
  if (!data.welcomeBonusGranted && currentPts < INITIAL_WELCOME_POINTS) {
    await setDoc(userRef, {
      points: INITIAL_WELCOME_POINTS,
      followersCount: Math.max(0, Number(data.followersCount) || 0),
      welcomeBonusGranted: true,
      lastActiveAt: serverTimestamp()
    }, { merge: true });
    return INITIAL_WELCOME_POINTS;
  }

  await setDoc(userRef, { lastActiveAt: serverTimestamp() }, { merge: true });
  return currentPts;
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
    const pts = snap.exists() ? (Number(snap.data().points) || INITIAL_WELCOME_POINTS) : INITIAL_WELCOME_POINTS;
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

function setFollowButtonUI(btn, isFollowing, followersCount = 0) {
  const safeCount = Math.max(0, Number(followersCount) || 0);
  if (isFollowing) {
    btn.textContent = `ফলোয়িং · আনফলো (${safeCount})`;
    btn.classList.add("active");
    btn.style.background = "#dc2626";
    btn.style.color = "#ffffff";
    btn.style.borderColor = "#dc2626";
  } else {
    btn.textContent = `ফলো (${safeCount})`;
    btn.classList.remove("active");
    btn.style.background = "";
    btn.style.color = "";
    btn.style.borderColor = "";
  }
}

function setShareButtonUI(btn, count, isShared) {
  if (isShared) {
    btn.textContent = `শেয়ার করা হয়েছে (${count})`;
    btn.classList.add("active");
    btn.disabled = true;
    btn.style.opacity = "0.75";
  } else {
    btn.textContent = `শেয়ার (${count})`;
    btn.classList.remove("active");
    btn.disabled = false;
    btn.style.opacity = "";
  }
}

function openShareDestinationModal({ vid, videoUrl, onComplete }) {
  const existing = document.getElementById("proximadeShareModal");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "proximadeShareModal";
  overlay.style.cssText = `
    position: fixed; inset: 0; background: rgba(0,0,0,0.72);
    display: flex; align-items: center; justify-content: center; z-index: 9999; padding: 16px;
  `;

  const box = document.createElement("div");
  box.style.cssText = `
    width: 100%; max-width: 340px; background: #141418; color: #fff;
    border: 1px solid #2c2c35; border-radius: 14px; padding: 16px;
    display: flex; flex-direction: column; gap: 10px;
  `;

  const title = document.createElement("div");
  title.textContent = "কোথায় শেয়ার করবেন? (+5 পয়েন্ট)";
  title.style.cssText = "font-weight: 700; font-size: 15px; margin-bottom: 4px;";

  const encodedUrl = encodeURIComponent(videoUrl);
  const encodedText = encodeURIComponent(`Proximade ভিডিও দেখুন: ${videoUrl}`);

  const targets = [
    { label: "নিজের প্রোফাইলে শেয়ার", channel: "profile", url: null },
    { label: "WhatsApp", channel: "whatsapp", url: `https://wa.me/?text=${encodedText}` },
    { label: "Facebook", channel: "facebook", url: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}` },
    { label: "Messenger", channel: "messenger", url: `https://www.facebook.com/dialog/send?link=${encodedUrl}&app_id=360691738000&redirect_uri=${encodedUrl}` }
  ];

  box.appendChild(title);

  targets.forEach((t) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = t.label;
    btn.style.cssText = `
      padding: 10px 12px; border-radius: 10px; border: 1px solid #353542;
      background: #1f1f27; color: #fff; font-size: 14px; text-align: left; cursor: pointer;
    `;
    btn.addEventListener("click", async () => {
      overlay.remove();
      if (t.channel === "profile") {
        await setDoc(doc(db, "users", currentUser.uid, "reposts", vid), {
          videoId: vid,
          videoUrl,
          sharedAt: serverTimestamp()
        }, { merge: true });
      } else {
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(videoUrl).catch(() => {});
        }
        window.open(t.url, "_blank", "noopener,noreferrer");
      }
      await onComplete(t.channel);
    });
    box.appendChild(btn);
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "বাতিল";
  cancelBtn.style.cssText = `
    padding: 9px 12px; border-radius: 10px; border: none;
    background: #dc2626; color: #fff; font-size: 13px; margin-top: 4px; cursor: pointer;
  `;
  cancelBtn.addEventListener("click", () => {
    overlay.remove();
    onComplete(null);
  });
  box.appendChild(cancelBtn);

  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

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
      const watchKey = currentUser ? `${vid}_${currentUser.uid}` : null;
      const engRef = currentUser ? doc(db, "videos", vid, "engagements", currentUser.uid) : null;

      if (engRef && watchKey) {
        getDoc(engRef).then((engSnap) => {
          if (engSnap.exists()) {
            const d = engSnap.data();
            watchedMarks.set(watchKey, {
              w20: Boolean(d.watch20),
              w40: Boolean(d.watch40)
            });
          }
        }).catch(() => {});
      }

      video.addEventListener("timeupdate", async () => {
        if (!currentUser || !engRef || !watchKey || video.currentTime <= maxSec) return;
        maxSec = video.currentTime;
        const mark = watchedMarks.get(watchKey) || { w20: false, w40: false };

        if (maxSec >= 20 && !mark.w20) {
          mark.w20 = true;
          watchedMarks.set(watchKey, mark);
          await setDoc(engRef, {
            userId: currentUser.uid,
            watch20: true,
            updatedAt: serverTimestamp()
          }, { merge: true });
          await grantHiddenPoints(SECRET_REWARDS.watch20);
        }

        if (maxSec >= 40 && !mark.w40) {
          mark.w40 = true;
          watchedMarks.set(watchKey, mark);
          await setDoc(engRef, {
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
      let isFollowing = false;
      let currentFollowersCount = 0;
      setFollowButtonUI(followBtn, false, 0);

      const creatorRef = doc(db, "users", data.authorId);
      const followDocId = currentUser ? `${currentUser.uid}_${data.authorId}` : null;
      const fRef = followDocId ? doc(db, "follows", followDocId) : null;

      if (currentUser && currentUser.uid === data.authorId) {
        followBtn.disabled = true;
        onSnapshot(creatorRef, (cSnap) => {
          const cnt = cSnap.exists() ? Math.max(0, Number(cSnap.data().followersCount) || 0) : 0;
          followBtn.textContent = `নিজের ভিডিও (${cnt})`;
        });
      } else {
        onSnapshot(creatorRef, (cSnap) => {
          currentFollowersCount = cSnap.exists() ? Math.max(0, Number(cSnap.data().followersCount) || 0) : 0;
          setFollowButtonUI(followBtn, isFollowing, currentFollowersCount);
        });

        if (fRef) {
          getDoc(fRef).then((fSnap) => {
            if (fSnap.exists()) {
              isFollowing = true;
              followedCreators.add(data.authorId);
              setFollowButtonUI(followBtn, true, currentFollowersCount);
            }
          }).catch(() => {});
        }

        followBtn.addEventListener("click", async () => {
          if (!currentUser || !fRef) return;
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
              const nextCount = Math.max(0, latestCount - 1);
              await setDoc(creatorRef, {
                followersCount: nextCount,
                updatedAt: serverTimestamp()
              }, { merge: true });

              isFollowing = false;
              currentFollowersCount = nextCount;
              setFollowButtonUI(followBtn, false, nextCount);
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

              isFollowing = true;
              currentFollowersCount += 1;
              setFollowButtonUI(followBtn, true, currentFollowersCount);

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
      }
      meta.appendChild(followBtn);

      const actions = document.createElement("div");
      actions.className = "actions";

      const likeBtn = document.createElement("button");
      likeBtn.className = "secondary";
      let isLiked = false;
      let currentLikesCount = Math.max(0, Number(data.likesCount) || 0);
      likeBtn.textContent = `লাইক (${currentLikesCount})`;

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
      let currentSharesCount = Math.max(0, Number(data.sharesCount) || 0);
      const shareKey = currentUser ? `${vid}_${currentUser.uid}` : null;
      let isShared = shareKey ? sharedVideos.has(shareKey) : false;
      setShareButtonUI(shareBtn, currentSharesCount, isShared);

      if (engRef && shareKey) {
        getDoc(engRef).then((engSnap) => {
          if (engSnap.exists() && engSnap.data().shared === true) {
            isShared = true;
            sharedVideos.add(shareKey);
            setShareButtonUI(shareBtn, currentSharesCount, true);
          }
        }).catch(() => {});
      }

      shareBtn.addEventListener("click", async () => {
        if (!currentUser || !engRef || !shareKey || isShared) return;
        if (shareBusy.has(shareKey) || sharedVideos.has(shareKey)) return;
        shareBusy.add(shareKey);
        shareBtn.disabled = true;

        openShareDestinationModal({
          vid,
          videoUrl: data.videoUrl,
          onComplete: async (channel) => {
            try {
              if (!channel) {
                shareBtn.disabled = false;
                return;
              }

              const engSnap = await getDoc(engRef);
              if (engSnap.exists() && engSnap.data().shared === true) {
                isShared = true;
                sharedVideos.add(shareKey);
                setShareButtonUI(shareBtn, currentSharesCount, true);
                return;
              }

              await setDoc(engRef, {
                userId: currentUser.uid,
                shared: true,
                sharedChannel: channel,
                sharedAt: serverTimestamp(),
                updatedAt: serverTimestamp()
              }, { merge: true });

              await setDoc(doc(db, "videos", vid), {
                sharesCount: increment(1)
              }, { merge: true });

              currentSharesCount += 1;
              isShared = true;
              sharedVideos.add(shareKey);
              setShareButtonUI(shareBtn, currentSharesCount, true);
              await grantHiddenPoints(SECRET_REWARDS.share);
            } finally {
              shareBusy.delete(shareKey);
            }
          }
        });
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
    await ensureWelcomeAccount(user.uid);
    watchUserProgress(user.uid);
    listenFeed();
  } else {
    await signInAnonymously(auth);
  }
});
