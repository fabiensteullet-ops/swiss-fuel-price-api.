
(() => {
  "use strict";

  const form = document.getElementById("priceForm");
  if (!form) return;

  const panel = document.createElement("div");

  panel.innerHTML = `
    <button type="button" id="ocrCamera">
      📷 Photographier les prix
    </button>

    <button type="button" id="ocrGallery"
      class="secondary">
      🖼️ Choisir une photo
    </button>

    <input type="file" id="ocrFile"
      accept="image/*" hidden>

    <div id="ocrTools" hidden>

      <label for="ocrMode">
        Type de reconnaissance
      </label>

      <select id="ocrMode">
        <option value="led">
          Panneau numérique LED
        </option>
        <option value="classic">
          Texte et prix imprimés
        </option>
      </select>

      <p class="small">
        Encadrez un seul prix avec votre doigt,
        sans inclure le nom du carburant.
      </p>

      <canvas id="ocrCanvas"
        style="width:100%;
        height:auto;
        touch-action:none;
        border-radius:8px;
        margin-top:10px;">
      </canvas>

      <button type="button" id="ocrReset"
        class="secondary">
        ↔️ Réinitialiser le cadrage
      </button>

      <button type="button" id="ocrAnalyze">
        🔍 Analyser le prix
      </button>

    </div>

    <p id="ocrStatus" class="small"
      role="status"></p>

    <div id="ocrResults"></div>

    <details style="margin-top:12px;">
      <summary class="small">
        Diagnostic de reconnaissance
      </summary>

      <pre id="ocrDebug"
        style="white-space:pre-wrap;
        overflow-wrap:anywhere;
        font-size:12px;"></pre>
    </details>

    <p class="small">
      OCR 1.8.2 — Vérification obligatoire
      avant enregistrement.
    </p>
  `;

  form.before(panel);

  const get = id => document.getElementById(id);

  const file = get("ocrFile");
  const canvas = get("ocrCanvas");
  const ctx = canvas.getContext("2d");
  const status = get("ocrStatus");
  const results = get("ocrResults");
  const debug = get("ocrDebug");

  let photo = null;
  let selection = null;
  let startPoint = null;
  let pointerId = null;
  let busy = false;
  let generation = 0;
  let library = null;

  // =====================================
  // MOTEUR TESSERACT
  // =====================================

  function loadOCR() {

    if (window.Tesseract) {
      return Promise.resolve();
    }

    if (!library) {

      library = new Promise((resolve, reject) => {

        const script = document.createElement("script");

        script.src =
          "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";

        script.onload = () => {

          if (window.Tesseract) {

            resolve();

          } else {

            library = null;
            script.remove();

            reject(
              new Error("Moteur OCR indisponible.")
            );
          }
        };

        script.onerror = () => {

          library = null;
          script.remove();

          reject(
            new Error("Chargement OCR impossible.")
          );
        };

        document.head.appendChild(script);
      });
    }

    return library;
  }

  // =====================================
  // CAMERA ET GALERIE
  // =====================================

  function choosePhoto(camera) {

    if (busy || saving) return;

    file.value = "";

    if (camera) {

      file.setAttribute(
        "capture",
        "environment"
      );

    } else {

      file.removeAttribute("capture");
    }

    file.click();
  }

  get("ocrCamera").onclick =
    () => choosePhoto(true);

  get("ocrGallery").onclick =
    () => choosePhoto(false);

  function setBusy(value) {

    busy = value;

    for (const id of [
      "ocrCamera",
      "ocrGallery",
      "ocrAnalyze",
      "ocrReset",
      "ocrMode"
    ]) {

      get(id).disabled = value;
    }
  }

  function resetAll() {

    generation++;

    photo = null;
    selection = null;
    startPoint = null;
    pointerId = null;

    results.replaceChildren();

    status.textContent = "";
    debug.textContent = "";

    get("ocrTools").hidden = true;

    canvas.width = 1;
    canvas.height = 1;
  }

  const observer = new MutationObserver(
    resetAll
  );

  observer.observe(get("selectedStation"), {

    childList: true,
    subtree: true,
    characterData: true

  });

  // =====================================
  // CHARGEMENT DE LA PHOTO
  // =====================================

  file.onchange = async () => {

    const image = file.files[0];

    if (
      !image ||
      busy ||
      saving ||
      !selectedStation
    ) return;

    if (image.size > 20 * 1024 * 1024) {

      status.textContent =
        "Photo trop volumineuse (20 Mo maximum).";

      return;
    }

    resetAll();

    const token = generation;

    const url = URL.createObjectURL(image);

    setBusy(true);

    try {

      const img = await new Promise(
        (resolve, reject) => {

          const element = new Image();

          element.onload =
            () => resolve(element);

          element.onerror =
            () => reject(
              new Error("Photo illisible.")
            );

          element.src = url;
        }
      );

      if (token !== generation) return;

      const scale = Math.min(
        1,
        2400 / Math.max(
          img.naturalWidth,
          img.naturalHeight
        )
      );

      photo = document.createElement("canvas");

      photo.width = Math.max(
        1,
        Math.round(img.naturalWidth * scale)
      );

      photo.height = Math.max(
        1,
        Math.round(img.naturalHeight * scale)
      );

      photo.getContext("2d").drawImage(
        img,
        0,
        0,
        photo.width,
        photo.height
      );

      canvas.width = photo.width;
      canvas.height = photo.height;

      get("ocrTools").hidden = false;

      redraw();

      status.textContent =
        "Encadrez un prix puis lancez l'analyse.";

    } catch (error) {

      if (token === generation) {

        status.textContent = error.message;
      }

    } finally {

      URL.revokeObjectURL(url);

      setBusy(false);
    }
  };

  // =====================================
  // CADRAGE TACTILE
  // =====================================

  function point(event) {

    const rect = canvas.getBoundingClientRect();

    return {

      x: Math.max(
        0,
        Math.min(
          canvas.width,
          (event.clientX - rect.left) *
          canvas.width / rect.width
        )
      ),

      y: Math.max(
        0,
        Math.min(
          canvas.height,
          (event.clientY - rect.top) *
          canvas.height / rect.height
        )
      )
    };
  }

  function redraw() {

    if (!photo) return;

    ctx.clearRect(
      0, 0,
      canvas.width,
      canvas.height
    );

    ctx.drawImage(photo, 0, 0);

    if (!selection) return;

    const {x, y, w, h} = selection;

    ctx.fillStyle = "rgba(0,0,0,0.40)";

    ctx.fillRect(
      0, 0,
      canvas.width,
      y
    );

    ctx.fillRect(
      0, y + h,
      canvas.width,
      canvas.height - y - h
    );

    ctx.fillRect(
      0, y,
      x, h
    );

    ctx.fillRect(
      x + w, y,
      canvas.width - x - w,
      h
    );

    ctx.strokeStyle = "#22c55e";

    ctx.lineWidth = Math.max(
      3,
      canvas.width / 150
    );

    ctx.strokeRect(x, y, w, h);
  }

  canvas.addEventListener(
    "pointerdown",
    event => {

      if (busy || !photo) return;

      if (pointerId !== null) return;

      event.preventDefault();

      pointerId = event.pointerId;

      canvas.setPointerCapture(pointerId);

      startPoint = point(event);

      selection = null;

      redraw();
    }
  );

  canvas.addEventListener(
    "pointermove",
    event => {

      if (
        busy ||
        !startPoint ||
        event.pointerId !== pointerId
      ) return;

      const end = point(event);

      selection = {

        x: Math.min(startPoint.x, end.x),

        y: Math.min(startPoint.y, end.y),

        w: Math.abs(end.x - startPoint.x),

        h: Math.abs(end.y - startPoint.y)
      };

      redraw();
    }
  );

  function finishSelection(event) {

    if (event.pointerId !== pointerId) return;

    startPoint = null;
    pointerId = null;

    if (
      selection &&
      (
        selection.w < 15 ||
        selection.h < 10
      )
    ) {

      selection = null;
    }

    redraw();
  }

  canvas.addEventListener(
    "pointerup",
    finishSelection
  );

  canvas.addEventListener(
    "pointercancel",
    finishSelection
  );

  get("ocrReset").onclick = () => {

    if (busy) return;

    selection = null;

    redraw();
  };

  // =====================================
  // EXTRACTION DE LA ZONE
  // =====================================

  function cropImage() {

    const area = selection || {

      x: 0,
      y: 0,
      w: photo.width,
      h: photo.height
    };

    const scale = Math.min(
      4,
      1200 / Math.max(area.w, area.h)
    );

    const crop = document.createElement("canvas");

    crop.width = Math.max(
      1,
      Math.round(area.w * scale)
    );

    crop.height = Math.max(
      1,
      Math.round(area.h * scale)
    );

    const c = crop.getContext("2d");

    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";

    c.drawImage(

      photo,

      area.x,
      area.y,
      area.w,
      area.h,

      0,
      0,
      crop.width,
      crop.height

    );

    return crop;
  }

  // =====================================
  // FILTRES POUR CHIFFRES LED
  // =====================================

  function createMask(source, mode, threshold) {

    const c = document.createElement("canvas");

    c.width = source.width;
    c.height = source.height;

    const context = c.getContext("2d", {
      willReadFrequently: true
    });

    context.drawImage(source, 0, 0);

    const pixels = context.getImageData(
      0, 0,
      c.width,
      c.height
    );

    const data = pixels.data;

    const mask = new Uint8Array(
      c.width * c.height
    );

    for (
      let i = 0, p = 0;
      i < data.length;
      i += 4, p++
    ) {

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const gray =
        r * 0.299 +
        g * 0.587 +
        b * 0.114;

      let active = false;

      if (mode === "bright") {

        active = gray >= threshold;

      } else if (mode === "red") {

        active =
          r > 130 &&
          r - Math.max(g, b) > threshold;

      } else if (mode === "lightred") {

        active =
          r > 180 &&
          g > threshold &&
          b > threshold;

      } else if (mode === "dark") {

        active = gray < threshold;
      }

      mask[p] = active ? 1 : 0;

      const value = active ? 0 : 255;

      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }

    context.putImageData(pixels, 0, 0);

    return {

      canvas: c,
      mask,
      width: c.width,
      height: c.height
    };
  }

  // =====================================
  // CHIFFRES A SEPT SEGMENTS
  // =====================================

  // Ordre des segments :
  // haut, haut gauche, haut droite,
  // milieu, bas gauche, bas droite, bas.

  const DIGITS = {

    "0": "1110111",
    "1": "0010010",
    "2": "1011101",
    "3": "1011011",
    "4": "0111010",
    "5": "1101011",
    "6": "1101111",
    "7": "1010010",
    "8": "1111111",
    "9": "1111011"
  };

  function segmentDensity(
    image,
    box,
    x1, y1,
    x2, y2
  ) {

    const left = Math.floor(
      box.x + box.w * x1
    );

    const right = Math.ceil(
      box.x + box.w * x2
    );

    const top = Math.floor(
      box.y + box.h * y1
    );

    const bottom = Math.ceil(
      box.y + box.h * y2
    );

    let active = 0;
    let total = 0;

    for (let y = top; y < bottom; y++) {

      for (let x = left; x < right; x++) {

        if (
          x < 0 ||
          y < 0 ||
          x >= image.width ||
          y >= image.height
        ) continue;

        total++;

        active += image.mask[
          y * image.width + x
        ];
      }
    }

    return total ? active / total : 0;
  }

  function decodeDigit(image, box) {

    if (
      box.h > 10 &&
      box.w / box.h < 0.24
    ) {

      const density = segmentDensity(
        image,
        box,
        0, 0, 1, 1
      );

      if (density >= 0.30) {

        return "1";
      }

      return null;
    }

    const regions = [

      [0.22, 0.00, 0.78, 0.20],

      [0.00, 0.12, 0.30, 0.45],

      [0.70, 0.12, 1.00, 0.45],

      [0.22, 0.40, 0.78, 0.60],

      [0.00, 0.55, 0.30, 0.88],

      [0.70, 0.55, 1.00, 0.88],

      [0.22, 0.80, 0.78, 1.00]
    ];

    const densities = regions.map(
      region => segmentDensity(
        image,
        box,
        ...region
      )
    );

    const pattern = densities.map(
      density => density >= 0.32
        ? "1"
        : "0"
    ).join("");

    for (
      const [digit, expected]
      of Object.entries(DIGITS)
    ) {

      if (pattern === expected) {

        return digit;
      }
    }

    return null;
  }

  // =====================================
  // SEPARATION DES CHIFFRES
  // =====================================

  function findDigitBoxes(image) {

    const {mask, width, height} = image;

    const columns = new Uint32Array(width);

    for (let x = 0; x < width; x++) {

      for (let y = 0; y < height; y++) {

        columns[x] += mask[y * width + x];
      }
    }

    const minimum = Math.max(
      2,
      Math.round(height * 0.025)
    );

    const boxes = [];

    let start = -1;

    for (let x = 0; x <= width; x++) {

      const active =
        x < width &&
        columns[x] >= minimum;

      if (active && start < 0) {

        start = x;
      }

      if (!active && start >= 0) {

        const end = x;

        let top = height;
        let bottom = -1;

        for (
          let xx = start;
          xx < end;
          xx++
        ) {

          for (
            let yy = 0;
            yy < height;
            yy++
          ) {

            if (mask[yy * width + xx]) {

              top = Math.min(top, yy);

              bottom = Math.max(bottom, yy);
            }
          }
        }

        if (bottom >= top) {

          boxes.push({

            x: start,

            y: top,

            w: end - start,

            h: bottom - top + 1
          });
        }

        start = -1;
      }
    }

    const maxHeight = Math.max(
      0,
      ...boxes.map(box => box.h)
    );

    if (maxHeight < 12) return [];

    // Elimine notamment le point decimal.
    // Conserve les petits chiffres finaux.

    return boxes.filter(box =>

      box.h >= maxHeight * 0.32 &&
      box.w >= 2 &&
      box.w / box.h < 1.2

    );
  }

  function readSevenSegments(image) {

    const boxes = findDigitBoxes(image);

    if (
      boxes.length !== 3 &&
      boxes.length !== 4
    ) {

      return {

        text: "",
        boxes: boxes.length
      };
    }

    const digits = boxes.map(
      box => decodeDigit(image, box)
    );

    if (digits.some(digit => digit === null)) {

      return {

        text: digits.map(
          digit => digit ?? "?"
        ).join(""),

        boxes: boxes.length
      };
    }

    return {

      text: digits.join(""),

      boxes: boxes.length
    };
  }

  // =====================================
  // VALIDATION DES PRIX
  // =====================================

  function extractPrices(text) {

    const prices = new Set();

    function add(value) {

      const n = Number(value);

      if (
        Number.isFinite(n) &&
        n >= 0.5 &&
        n <= 5
      ) {

        prices.add(n.toFixed(3));
      }
    }

    const clean = text
      .replace(/,/g, ".")
      .trim();

    const matches = clean.match(
      /\b[0-5]\.\d{2,3}\b/g
    ) || [];

    for (const match of matches) {

      add(match);
    }

    // Accepte les chiffres compacts
    // uniquement sur une ligne isolee.

    for (const line of clean.split(/\r?\n/)) {

      const value = line.trim();

      if (/^[0-5]\d{2,3}$/.test(value)) {

        add(
          value[0] + "." + value.slice(1)
        );
      }
    }

    return [...prices];
  }

  // =====================================
  // AFFICHAGE DES RESULTATS
  // =====================================

  function renderResults(items, isCurrent) {

    results.replaceChildren();

    const heading = document.createElement("p");

    heading.textContent =
      "Vérifiez le prix sur la photo puis choisissez le carburant.";

    results.appendChild(heading);

    for (const item of items) {

      const row = document.createElement("div");

      row.className = "searchItem";

      const label = document.createElement("strong");

      label.textContent =
        item.price + " CHF/L ?";

      row.appendChild(label);

      const info = document.createElement("p");

      info.className = "small";

      info.textContent =
        "Méthodes : " +
        [...item.methods].join(", ") +
        ". Prix à confirmer.";

      row.appendChild(info);

      const select = document.createElement("select");

      const options = [

        ["", "Choisir le carburant"],

        ["price95", "Essence SP95"],

        ["price98", "Essence SP98"],

        ["priceDiesel", "Diesel"]
      ];

      for (const [value, name] of options) {

        const option =
          document.createElement("option");

        option.value = value;
        option.textContent = name;

        select.appendChild(option);
      }

      row.appendChild(select);

      const apply = document.createElement("button");

      apply.type = "button";

      apply.textContent =
        "Utiliser ce prix";

      apply.onclick = () => {

        if (
          !isCurrent() ||
          saving ||
          busy
        ) return;

        if (!select.value) {

          status.textContent =
            "Choisissez le carburant.";

          return;
        }

        const target = get(select.value);

        if (
          target.value &&
          !confirm("Remplacer le prix déjà saisi ?")
        ) return;

        target.value = item.price;

        status.textContent =
          "Prix ajouté. Vous pouvez cadrer le prix suivant.";
      };

      row.appendChild(apply);

      results.appendChild(row);
    }
  }

  // =====================================
  // ANALYSE PRINCIPALE
  // =====================================

  get("ocrAnalyze").onclick = async () => {

    if (
      busy ||
      saving ||
      !photo ||
      !selectedStation
    ) return;

    const mode = get("ocrMode").value;

    if (mode === "led" && !selection) {

      status.textContent =
        "Encadrez d'abord un seul prix avec votre doigt.";

      return;
    }

    const token = generation;

    const stationId = selectedStation.id;

    const isCurrent = () =>

      generation === token &&
      selectedStation &&
      selectedStation.id === stationId &&
      currentPage === "Station";

    setBusy(true);

    results.replaceChildren();

    debug.textContent = "";

    let worker = null;

    const detected = new Map();

    function addPrices(text, method) {

      for (const price of extractPrices(text)) {

        if (!detected.has(price)) {

          detected.set(price, {

            price,

            methods: new Set()
          });
        }

        detected.get(price).methods.add(method);
      }
    }

    try {

      const crop = cropImage();

      const filters = [

        ["bright", 175],

        ["bright", 205],

        ["lightred", 110],

        ["lightred", 160],

        ["red", 45],

        ["dark", 100]
      ];

      // -------------------------------
      // MOTEUR SEPT SEGMENTS
      // -------------------------------

      if (mode === "led") {

        for (let i = 0; i < filters.length; i++) {

          if (!isCurrent()) return;

          status.textContent =
            "Analyse LED " +
            (i + 1) +
            "/" +
            filters.length;

          const [name, threshold] = filters[i];

          const image = createMask(
            crop,
            name,
            threshold
          );

          const result = readSevenSegments(
            image
          );

          const method =
            "LED " + name + " " + threshold;

          debug.textContent +=

            method + " : " +

            (result.text || "aucune lecture") +

            " (" + result.boxes + " zones)\n";

          addPrices(result.text, method);

          image.canvas.width = 1;
          image.canvas.height = 1;

          await new Promise(
            resolve => setTimeout(resolve, 0)
          );
        }
      }

      // -------------------------------
      // MOTEUR OCR CLASSIQUE
      // -------------------------------

      try {

        status.textContent =
          "Chargement du moteur OCR classique...";

        await loadOCR();

        if (!isCurrent()) return;

        worker = await Tesseract.createWorker(

          "eng",

          1,

          {
            logger: message => {

              if (
                isCurrent() &&
                message.status === "recognizing text"
              ) {

                status.textContent =
                  "Analyse OCR : " +
                  Math.round(
                    message.progress * 100
                  ) +
                  " %";
              }
            }
          }
        );

        await worker.setParameters({

          tessedit_pageseg_mode:
            selection ? "7" : "11",

          tessedit_char_whitelist:
            "0123456789.,"
        });

        const original =
          await worker.recognize(crop);

        if (!isCurrent()) return;

        const text = original.data.text || "";

        debug.textContent +=
          "\nOCR original : " + text + "\n";

        addPrices(text, "OCR original");

        if (mode === "led") {

          for (const [name, threshold] of [
            ["bright", 175],
            ["lightred", 110]
          ]) {

            if (!isCurrent()) return;

            const image = createMask(
              crop,
              name,
              threshold
            );

            try {

              const response =
                await worker.recognize(
                  image.canvas
                );

              if (!isCurrent()) return;

              const text =
                response.data.text || "";

              const method =
                "OCR " + name;

              debug.textContent +=
                method + " : " + text + "\n";

              addPrices(text, method);

            } finally {

              image.canvas.width = 1;
              image.canvas.height = 1;
            }
          }
        }

      } catch (error) {

        if (!isCurrent()) return;

        debug.textContent +=
          "\nErreur OCR : " + error.message;
      }

      if (!isCurrent()) return;

      const items = [...detected.values()];

      items.sort(
        (a, b) =>
          b.methods.size - a.methods.size
      );

      if (!items.length) {

        status.textContent =
          "Aucun prix reconnu. Ajustez le cadrage ou utilisez la saisie manuelle.";

        return;
      }

      status.textContent =
        items.length +
        " prix potentiel(s). Vérification obligatoire.";

      renderResults(items, isCurrent);

    } catch (error) {

      if (isCurrent()) {

        status.textContent =
          "Analyse impossible : " +
          error.message;
      }

    } finally {

      try {

        if (worker) {

          await worker.terminate();
        }

      } catch (error) {

        console.error(error);

      } finally {

        setBusy(false);
      }
    }
  };

})();
