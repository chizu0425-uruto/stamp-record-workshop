(() => {
  "use strict";

  const canvas = document.getElementById("cardCanvas");
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const canvasWrap = document.getElementById("canvasWrap");

  const els = {
    primaryLabel: document.getElementById("primaryLabel"),
    secondaryLabel: document.getElementById("secondaryLabel"),
    primary: document.getElementById("primaryInput"),
    secondary: document.getElementById("secondaryInput"),
    date: document.getElementById("dateInput"),
    locationOptions: document.getElementById("locationOptions"),
    locationDetail: document.getElementById("locationDetailInput"),
    memo: document.getElementById("memoInput"),
    memoCount: document.getElementById("memoCount"),
    imageInput: document.getElementById("imageInput"),
    imageControls: document.getElementById("imageControls"),
    uploadLabel: document.getElementById("uploadLabel"),
    zoom: document.getElementById("zoomRange"),
    zoomOutput: document.getElementById("zoomOutput"),
    rotation: document.getElementById("rotationRange"),
    rotationOutput: document.getElementById("rotationOutput"),
    transparency: document.getElementById("transparencyToggle"),
    threshold: document.getElementById("thresholdRange"),
    thresholdOutput: document.getElementById("thresholdOutput"),
    thresholdControl: document.getElementById("thresholdControl"),
    fit: document.getElementById("fitButton"),
    removeImage: document.getElementById("removeImageButton"),
    reset: document.getElementById("resetButton"),
    save: document.getElementById("saveButton"),
    toast: document.getElementById("toast"),
    dragHint: document.getElementById("dragHint")
  };

  const categories = {
    station: {
      badge: "駅スタンプ",
      primaryLabel: "駅名",
      primaryPlaceholder: "例：津田沼駅",
      secondaryLabel: "路線",
      secondaryPlaceholder: "例：総武線",
      locations: ["改札内", "改札外", "駅構内", "店舗", "その他"]
    },
    facility: {
      badge: "施設・観光地",
      primaryLabel: "施設・観光地名",
      primaryPlaceholder: "例：熊本城",
      secondaryLabel: "地域",
      secondaryPlaceholder: "例：熊本県熊本市",
      locations: ["施設内", "施設外", "受付・案内所", "店舗", "その他"]
    },
    event: {
      badge: "イベント",
      primaryLabel: "イベント名",
      primaryPlaceholder: "例：スタンプラリー",
      secondaryLabel: "会場",
      secondaryPlaceholder: "例：舞浜駅周辺",
      locations: ["会場内", "会場外", "受付", "店舗", "その他"]
    },
    other: {
      badge: "その他",
      primaryLabel: "名称",
      primaryPlaceholder: "スタンプの名前",
      secondaryLabel: "入手場所",
      secondaryPlaceholder: "入手した場所",
      locations: ["屋内", "屋外", "店舗", "その他"]
    }
  };

  const state = {
    category: "station",
    location: "改札内",
    image: null,
    imageBlob: null,
    processedCanvas: null,
    x: 780,
    y: 375,
    scale: 1,
    baseScale: 1,
    rotation: 0,
    threshold: 55,
    transparent: true
  };

  const STORAGE_KEY = "rurobahn-stamp-record-draft-v1";
  const DB_NAME = "rurobahn-stamp-record";
  const DB_STORE = "drafts";
  let renderFrame = 0;
  let processTimer = 0;
  let toastTimer = 0;
  const pointers = new Map();
  let gesture = null;

  function getCategory() {
    return document.querySelector('input[name="category"]:checked')?.value || "station";
  }

  function makeLocationOptions(selected) {
    const options = categories[state.category].locations;
    if (!options.includes(selected)) selected = options[0];
    state.location = selected;
    els.locationOptions.innerHTML = options.map((value, index) => `
      <label>
        <input type="radio" name="location" value="${escapeHtml(value)}" ${value === selected ? "checked" : ""}>
        <span>${escapeHtml(value)}</span>
      </label>
    `).join("");
    els.locationOptions.querySelectorAll('input[name="location"]').forEach(input => {
      input.addEventListener("change", () => {
        state.location = input.value;
        persistFields();
        scheduleRender();
      });
    });
  }

  function updateCategoryUI(preserveLocation = false) {
    state.category = getCategory();
    const config = categories[state.category];
    els.primaryLabel.textContent = config.primaryLabel;
    els.secondaryLabel.textContent = config.secondaryLabel;
    els.primary.placeholder = config.primaryPlaceholder;
    els.secondary.placeholder = config.secondaryPlaceholder;
    makeLocationOptions(preserveLocation ? state.location : config.locations[0]);
    scheduleRender();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);
  }

  function drawGrid() {
    ctx.fillStyle = "#f7f4df";
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.lineWidth = 1;
    for (let x = 0; x <= 1080; x += 30) {
      ctx.strokeStyle = x % 150 === 0 ? "rgba(82,117,126,.17)" : "rgba(82,117,126,.075)";
      ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, 1080); ctx.stroke();
    }
    for (let y = 0; y <= 1080; y += 30) {
      ctx.strokeStyle = y % 150 === 0 ? "rgba(82,117,126,.17)" : "rgba(82,117,126,.075)";
      ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(1080, y + .5); ctx.stroke();
    }
  }

  function setFont(size, weight = 500) {
    ctx.font = `${weight} ${size}px -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", sans-serif`;
  }

  function drawTextFitted(text, x, y, maxWidth, startSize, minSize = 24, weight = 650) {
    const value = text || "—";
    let size = startSize;
    while (size > minSize) {
      setFont(size, weight);
      if (ctx.measureText(value).width <= maxWidth) break;
      size -= 2;
    }
    ctx.fillText(value, x, y, maxWidth);
  }

  function drawLabel(label, x, y) {
    ctx.fillStyle = "#5a7780";
    setFont(20, 750);
    ctx.fillText(label, x, y);
  }

  function drawLine(x1, y1, x2, y2, width = 2) {
    ctx.strokeStyle = "rgba(73,104,113,.56)";
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }

  function drawRoundRect(x, y, w, h, radius, fill, stroke = null, lineWidth = 2) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  }

  function formatDate(value) {
    if (!value) return "—";
    const [year, month, day] = value.split("-");
    return `${year}.${Number(month)}.${Number(day)}`;
  }

  function wrapLines(text, maxWidth, maxLines, fontSize) {
    if (!text) return ["—"];
    setFont(fontSize, 550);
    const chars = Array.from(text);
    const lines = [];
    let line = "";
    for (const char of chars) {
      const candidate = line + char;
      if (ctx.measureText(candidate).width > maxWidth && line) {
        lines.push(line);
        line = char;
        if (lines.length === maxLines - 1) break;
      } else {
        line = candidate;
      }
    }
    const consumed = lines.join("").length;
    const remaining = chars.slice(consumed).join("");
    if (lines.length === maxLines - 1 && remaining) {
      let finalLine = remaining;
      while (ctx.measureText(finalLine + "…").width > maxWidth && finalLine.length > 1) finalLine = finalLine.slice(0, -1);
      lines.push(finalLine.length < remaining.length ? finalLine + "…" : finalLine);
    } else if (line) {
      lines.push(line);
    }
    return lines.slice(0, maxLines);
  }

  function drawImageArea() {
    const x = 550, y = 175, w = 455, h = 430;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    if (state.image) {
      const source = state.processedCanvas || state.image;
      const drawW = source.width * state.baseScale * state.scale;
      const drawH = source.height * state.baseScale * state.scale;
      ctx.translate(state.x, state.y);
      ctx.rotate(state.rotation * Math.PI / 180);
      ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      ctx.fillStyle = "rgba(77,108,117,.08)";
      ctx.beginPath(); ctx.arc(778, 388, 142, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(77,108,117,.28)";
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 10]);
      ctx.beginPath(); ctx.arc(778, 388, 136, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(61,90,98,.54)";
      setFont(27, 700);
      ctx.textAlign = "center";
      ctx.fillText("スタンプ画像", 778, 382);
      setFont(19, 500);
      ctx.fillText("ここに配置されます", 778, 418);
      ctx.textAlign = "left";
    }
    ctx.restore();
  }

  function renderCard() {
    renderFrame = 0;
    drawGrid();

    ctx.fillStyle = "#466b76";
    setFont(22, 800);
    ctx.fillText("RUROBAHN", 76, 62);
    ctx.textAlign = "right";
    setFont(17, 700);
    ctx.fillStyle = "rgba(70,107,118,.67)";
    ctx.fillText("COLLECTION JOURNAL", 1004, 62);
    ctx.textAlign = "left";

    ctx.fillStyle = "#3f6672";
    setFont(50, 800);
    ctx.fillText("STAMP RECORD", 76, 132);
    drawLine(76, 151, 1004, 151, 4);

    const config = categories[state.category];
    setFont(20, 750);
    const badgeW = Math.max(118, ctx.measureText(config.badge).width + 42);
    drawRoundRect(1004 - badgeW, 91, badgeW, 42, 21, "#587984");
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.fillText(config.badge, 1004 - badgeW / 2, 120);
    ctx.textAlign = "left";

    drawLabel(config.primaryLabel, 76, 211);
    ctx.fillStyle = "#243c43";
    drawTextFitted(els.primary.value.trim(), 76, 263, 420, 39, 25, 680);
    drawLine(76, 280, 500, 280);

    drawLabel(config.secondaryLabel, 76, 329);
    ctx.fillStyle = "#243c43";
    drawTextFitted(els.secondary.value.trim(), 76, 381, 420, 34, 23, 620);
    drawLine(76, 397, 500, 397);

    drawLabel("採取日", 76, 447);
    ctx.fillStyle = "#243c43";
    drawTextFitted(formatDate(els.date.value), 76, 501, 420, 35, 25, 620);
    drawLine(76, 518, 500, 518);

    drawImageArea();

    ctx.fillStyle = "#496f7a";
    setFont(23, 800);
    ctx.fillText("LOCATION", 76, 647);
    drawLine(76, 662, 1004, 662, 3);

    drawLabel("設置場所", 76, 713);
    setFont(25, 700);
    const locationText = state.location || "—";
    const chipW = Math.max(130, ctx.measureText(locationText).width + 48);
    drawRoundRect(76, 735, chipW, 48, 12, "rgba(88,121,132,.14)", "rgba(88,121,132,.36)", 2);
    ctx.fillStyle = "#3d626d";
    ctx.textAlign = "center";
    ctx.fillText(locationText, 76 + chipW / 2, 768);
    ctx.textAlign = "left";

    drawLabel("具体的な場所", 370, 713);
    ctx.fillStyle = "#243c43";
    drawTextFitted(els.locationDetail.value.trim(), 370, 768, 634, 29, 21, 600);
    drawLine(370, 783, 1004, 783);

    ctx.fillStyle = "#496f7a";
    setFont(23, 800);
    ctx.fillText("MEMO", 76, 849);
    drawLine(76, 864, 1004, 864, 3);
    ctx.fillStyle = "#2c444a";
    const memoLines = wrapLines(els.memo.value.trim(), 908, 3, 27);
    setFont(27, 550);
    memoLines.forEach((line, index) => ctx.fillText(line, 76, 916 + index * 42));

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(61,94,103,.56)";
    setFont(16, 650);
    ctx.fillText("made with スタンプ記録工房", 1004, 1031);
    ctx.textAlign = "left";
  }

  function scheduleRender() {
    if (!renderFrame) renderFrame = requestAnimationFrame(renderCard);
  }

  function fitImage() {
    if (!state.image) return;
    const boxW = 400, boxH = 385;
    state.baseScale = Math.min(boxW / state.image.width, boxH / state.image.height);
    state.scale = 1;
    state.rotation = 0;
    state.x = 778;
    state.y = 388;
    els.zoom.value = "100";
    els.rotation.value = "0";
    updateControlOutputs();
    persistFields();
    scheduleRender();
  }

  function updateControlOutputs() {
    els.zoomOutput.value = `${Math.round(state.scale * 100)}%`;
    els.zoomOutput.textContent = `${Math.round(state.scale * 100)}%`;
    els.rotationOutput.value = `${Math.round(state.rotation)}°`;
    els.rotationOutput.textContent = `${Math.round(state.rotation)}°`;
    els.thresholdOutput.value = String(state.threshold);
    els.thresholdOutput.textContent = String(state.threshold);
  }

  function processWhiteBackground() {
    clearTimeout(processTimer);
    processTimer = setTimeout(() => {
      if (!state.image || !state.transparent) {
        state.processedCanvas = null;
        scheduleRender();
        return;
      }
      const maxSide = 1300;
      const ratio = Math.min(1, maxSide / Math.max(state.image.naturalWidth || state.image.width, state.image.naturalHeight || state.image.height));
      const w = Math.max(1, Math.round((state.image.naturalWidth || state.image.width) * ratio));
      const h = Math.max(1, Math.round((state.image.naturalHeight || state.image.height) * ratio));
      const work = document.createElement("canvas");
      work.width = w; work.height = h;
      const workCtx = work.getContext("2d", { willReadFrequently: true });
      workCtx.drawImage(state.image, 0, 0, w, h);
      const imageData = workCtx.getImageData(0, 0, w, h);
      const data = imageData.data;
      const strength = state.threshold / 100;
      const cutoff = 248 - strength * 78;
      const softness = 255 - cutoff;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const luminance = .2126 * r + .7152 * g + .0722 * b;
        const chroma = max - min;
        const neutralAllowance = 18 + strength * 36;
        if (luminance > cutoff && chroma < neutralAllowance) {
          const factor = Math.max(0, Math.min(1, (255 - luminance) / softness));
          data[i + 3] = Math.round(data[i + 3] * factor);
        }
      }
      workCtx.putImageData(imageData, 0, 0);
      state.processedCanvas = work;
      scheduleRender();
    }, 90);
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveImageBlob(blob) {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(blob, "image");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {}
  }

  async function loadImageBlob() {
    try {
      const db = await openDB();
      const blob = await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const request = tx.objectStore(DB_STORE).get("image");
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return blob;
    } catch (_) { return null; }
  }

  async function deleteImageBlob() {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete("image");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {}
  }

  function readBlobAsImage(blob) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("画像を読み込めませんでした")); };
      img.src = url;
    });
  }

  async function setImageBlob(blob, restoreTransform = false) {
    if (!blob) return;
    try {
      const img = await readBlobAsImage(blob);
      state.image = img;
      state.imageBlob = blob;
      els.imageControls.hidden = false;
      els.uploadLabel.textContent = "画像を変更";
      els.dragHint.textContent = "スタンプ画像は、プレビュー上で指やマウスで移動できます。";
      if (!restoreTransform) fitImage();
      processWhiteBackground();
      scheduleRender();
    } catch (error) {
      showToast(error.message || "画像を読み込めませんでした");
    }
  }

  async function removeCurrentImage() {
    state.image = null;
    state.imageBlob = null;
    state.processedCanvas = null;
    els.imageInput.value = "";
    els.imageControls.hidden = true;
    els.uploadLabel.textContent = "画像を選ぶ";
    els.dragHint.textContent = "画像を追加すると、プレビュー上で指で移動できます。";
    await deleteImageBlob();
    persistFields();
    scheduleRender();
  }

  function persistFields() {
    const draft = {
      category: state.category,
      primary: els.primary.value,
      secondary: els.secondary.value,
      date: els.date.value,
      location: state.location,
      locationDetail: els.locationDetail.value,
      memo: els.memo.value,
      transparent: state.transparent,
      threshold: state.threshold,
      imageTransform: {
        x: state.x, y: state.y, scale: state.scale, baseScale: state.baseScale, rotation: state.rotation
      }
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(draft)); } catch (_) {}
  }

  async function restoreDraft() {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); } catch (_) {}
    if (draft) {
      const categoryInput = document.querySelector(`input[name="category"][value="${draft.category}"]`);
      if (categoryInput) categoryInput.checked = true;
      state.category = draft.category || "station";
      state.location = draft.location || categories[state.category].locations[0];
      els.primary.value = draft.primary || "";
      els.secondary.value = draft.secondary || "";
      els.date.value = draft.date || "";
      els.locationDetail.value = draft.locationDetail || "";
      els.memo.value = draft.memo || "";
      state.transparent = draft.transparent !== false;
      state.threshold = Number.isFinite(Number(draft.threshold)) ? Number(draft.threshold) : 55;
      els.transparency.checked = state.transparent;
      els.threshold.value = String(state.threshold);
      if (draft.imageTransform) Object.assign(state, draft.imageTransform);
    }
    updateCategoryUI(true);
    els.memoCount.textContent = String(els.memo.value.length);
    els.thresholdControl.style.opacity = state.transparent ? "1" : ".42";
    updateControlOutputs();
    const blob = await loadImageBlob();
    if (blob) {
      await setImageBlob(blob, true);
      els.zoom.value = String(Math.round(state.scale * 100));
      els.rotation.value = String(Math.round(state.rotation));
      updateControlOutputs();
    }
    scheduleRender();
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height)
    };
  }

  function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

  canvasWrap.addEventListener("pointerdown", event => {
    if (!state.image) return;
    canvasWrap.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, canvasPoint(event));
    if (pointers.size === 1) {
      const point = [...pointers.values()][0];
      gesture = { type: "drag", start: point, x: state.x, y: state.y };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = { type: "pinch", distance: distance(a, b), scale: state.scale };
    }
  });

  canvasWrap.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId) || !state.image) return;
    pointers.set(event.pointerId, canvasPoint(event));
    if (pointers.size === 1 && gesture?.type === "drag") {
      const point = [...pointers.values()][0];
      state.x = gesture.x + point.x - gesture.start.x;
      state.y = gesture.y + point.y - gesture.start.y;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (gesture?.type !== "pinch") gesture = { type: "pinch", distance: distance(a, b), scale: state.scale };
      state.scale = Math.max(.2, Math.min(3, gesture.scale * distance(a, b) / Math.max(1, gesture.distance)));
      els.zoom.value = String(Math.round(state.scale * 100));
      updateControlOutputs();
    }
    scheduleRender();
  });

  function endPointer(event) {
    pointers.delete(event.pointerId);
    if (pointers.size === 1) {
      const point = [...pointers.values()][0];
      gesture = { type: "drag", start: point, x: state.x, y: state.y };
    } else if (pointers.size === 0) {
      gesture = null;
      persistFields();
    }
  }
  canvasWrap.addEventListener("pointerup", endPointer);
  canvasWrap.addEventListener("pointercancel", endPointer);

  document.querySelectorAll('input[name="category"]').forEach(input => {
    input.addEventListener("change", () => {
      updateCategoryUI(false);
      persistFields();
    });
  });

  [els.primary, els.secondary, els.date, els.locationDetail, els.memo].forEach(input => {
    input.addEventListener("input", () => {
      if (input === els.memo) els.memoCount.textContent = String(els.memo.value.length);
      persistFields();
      scheduleRender();
    });
  });

  els.imageInput.addEventListener("change", async () => {
    const blob = els.imageInput.files?.[0];
    if (!blob) return;
    await setImageBlob(blob, false);
    await saveImageBlob(blob);
    persistFields();
  });

  els.zoom.addEventListener("input", () => {
    state.scale = Number(els.zoom.value) / 100;
    updateControlOutputs();
    persistFields();
    scheduleRender();
  });
  els.rotation.addEventListener("input", () => {
    state.rotation = Number(els.rotation.value);
    updateControlOutputs();
    persistFields();
    scheduleRender();
  });
  els.threshold.addEventListener("input", () => {
    state.threshold = Number(els.threshold.value);
    updateControlOutputs();
    persistFields();
    processWhiteBackground();
  });
  els.transparency.addEventListener("change", () => {
    state.transparent = els.transparency.checked;
    els.thresholdControl.style.opacity = state.transparent ? "1" : ".42";
    persistFields();
    processWhiteBackground();
  });
  els.fit.addEventListener("click", fitImage);
  els.removeImage.addEventListener("click", removeCurrentImage);

  els.reset.addEventListener("click", async () => {
    if (!confirm("入力内容と選択した画像をリセットしますか？")) return;
    localStorage.removeItem(STORAGE_KEY);
    await deleteImageBlob();
    document.querySelector('input[name="category"][value="station"]').checked = true;
    state.category = "station";
    state.location = "改札内";
    els.primary.value = "";
    els.secondary.value = "";
    els.date.value = "";
    els.locationDetail.value = "";
    els.memo.value = "";
    els.memoCount.textContent = "0";
    state.transparent = true;
    state.threshold = 55;
    els.transparency.checked = true;
    els.threshold.value = "55";
    updateCategoryUI(false);
    await removeCurrentImage();
    updateControlOutputs();
    showToast("入力内容をリセットしました");
  });

  function canvasToBlob() {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("画像を作成できませんでした")), "image/png");
    });
  }

  function safeFileName(value) {
    return (value || "stamp").trim().replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_").slice(0, 40) || "stamp";
  }

  async function saveCard() {
    els.save.disabled = true;
    els.save.textContent = "画像を作成中…";
    try {
      renderCard();
      const blob = await canvasToBlob();
      const date = els.date.value || new Date().toISOString().slice(0, 10);
      const fileName = `RUROBAHN_${safeFileName(els.primary.value)}_${date}.png`;
      const file = new File([blob], fileName, { type: "image/png" });
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ files: [file], title: "RUROBAHN STAMP RECORD" });
        showToast("共有画面を開きました");
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("PNG画像を保存しました");
      }
    } catch (error) {
      if (error?.name !== "AbortError") showToast(error.message || "保存できませんでした");
    } finally {
      els.save.disabled = false;
      els.save.textContent = "画像を保存・共有";
    }
  }

  els.save.addEventListener("click", saveCard);

  function showToast(message) {
    clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add("show");
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
  }

  restoreDraft();
})();
