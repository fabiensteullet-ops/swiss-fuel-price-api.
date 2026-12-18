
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

    <img id="ocrPreview" hidden
      style="width:100%;max-height:350px;
      object-fit:contain;margin-top:12px;
      border-radius:10px;">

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
      OCR 1.8.1 — Vérifiez les prix reconnus
      avant de les enregistrer.
    </p>
  `;

  form.before(panel);

  const get = id => document.getElementById(id);

  const file = get("ocrFile");
  const status = get("ocrStatus");
  const preview = get("ocrPreview");
  const results = get("ocrResults");
  const debug = get("ocrDebug");

  let busy = false;
  let previewUrl = null;
  let library = null;
  let generation = 0;

  // =====================================
  // CHARGEMENT DU MOTEUR OCR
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
            reject(new Error("Moteur OCR indisponible."));
          }
        };

        script.onerror = () => {

          library = null;
          script.remove();

          reject(
            new Error("Impossible de charger le moteur OCR.")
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
      file.setAttribute("capture", "environment");
    } else {
      file.removeAttribute("capture");
    }

    file.click();
  }

  get("ocrCamera").onclick = () => choosePhoto(true);

  get("ocrGallery").onclick = () => choosePhoto(false);

  function resetOCR() {

    generation++;

    results.replaceChildren();

    status.textContent = "";
    debug.textContent = "";

    preview.hidden = true;
    preview.removeAttribute("src");

    if (previewUrl) {

      URL.revokeObjectURL(previewUrl);

      previewUrl = null;
    }
  }

  const observer = new MutationObserver(resetOCR);

  observer.observe(get("selectedStation"), {

    childList: true,
    subtree: true,
    characterData: true

  });

  // =====================================
  // CHARGEMENT DE LA PHOTO
  // =====================================

  function loadImage(url) {

    return new Promise((resolve, reject) => {

      const img = new Image();

      img.onload = () => resolve(img);

      img.onerror = () => reject(
        new Error("Impossible de lire cette photo.")
      );

      img.src = url;
    });
  }

  // =====================================
  // AGRANDISSEMENT ET FILTRES
  // =====================================

  function prepareImage(img, mode) {

    const canvas = document.createElement("canvas");

    const longest = Math.max(
      img.naturalWidth,
      img.naturalHeight
    );

    const scale = Math.min(
      3,
      2200 / longest
    );

    canvas.width = Math.max(
      1,
      Math.round(img.naturalWidth * scale)
    );

    canvas.height = Math.max(
      1,
      Math.round(img.naturalHeight * scale)
    );

    const ctx = canvas.getContext("2d", {
      willReadFrequently: true
    });

    ctx.fillStyle = "#ffffff";

    ctx.fillRect(
      0, 0,
      canvas.width,
      canvas.height
    );

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.drawImage(
      img,
      0, 0,
      canvas.width,
      canvas.height
    );

    if (mode === "original") {
      return canvas;
    }

    const pixels = ctx.getImageData(
      0, 0,
      canvas.width,
      canvas.height
    );

    const data = pixels.data;

    for (let i = 0; i < data.length; i += 4) {

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const gray =
        r * 0.299 +
        g * 0.587 +
        b * 0.114;

      let value = gray;

      // Contraste renforce

      if (mode === "contrast") {

        value = (gray - 128) * 1.8 + 128;
      }

      // Noir et blanc inverse

      if (mode === "inverse") {

        value = 255 - (
          (gray - 128) * 1.6 + 128
        );
      }

      // Detection des chiffres LED rouges

      if (mode === "red") {

        const redStrength =
          r - Math.max(g, b);

        const isRed =
          r > 95 &&
          redStrength > 25;

        value = isRed ? 0 : 255;
      }

      // Detection des chiffres lumineux

      if (mode === "bright") {

        value = gray > 165 ? 0 : 255;
      }

      value = Math.max(
        0,
        Math.min(255, value)
      );

      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }

    ctx.putImageData(pixels, 0, 0);

    return canvas;
  }

  // =====================================
  // EXTRACTION DES PRIX
  // =====================================

  function extractPrices(text) {

    const found = new Map();

    function add(value, inferred = false) {

      const number = Number(value);

      if (
        !Number.isFinite(number) ||
        number < 0.5 ||
        number > 5
      ) return;

      const price = number.toFixed(3);

      if (
        !found.has(price) ||
        found.get(price).inferred
      ) {

        found.set(price, {
          price,
          inferred
        });
      }
    }

    const lines = text.split(/\r?\n/);

    for (const rawLine of lines) {

      const line = rawLine
        .replace(/[’'·:]/g, ".")
        .replace(/(\d)[ \t]*[.,][ \t]*(\d)/g, "$1.$2");

      // Prix avec point ou virgule
      // Exemples : 1.58 / 1.580

      const normal =
        /(?:^|[^\d.,])([0-5][.,]\d{2,3})(?![\d.,])/g;

      let match;

      while ((match = normal.exec(line)) !== null) {

        add(match[1].replace(",", "."));
      }

      // Chiffres sans separateur
      // Exemple : 1580 devient 1.580
      // Hypothese a confirmer manuellement

      const compact =
        /(?:^|[^\d.,])([0-5]\d{2,3})(?![\d.,])/g;

      while ((match = compact.exec(line)) !== null) {

        const digits = match[1];

        add(
          digits[0] + "." + digits.slice(1),
          true
        );
      }

      // Prix avec chiffres espaces
      // Exemple : 1 580

      const spaced =
        /(?:^|[^\d.,])([0-5])[ \t]+(\d{2,3})(?![\d.,])/g;

      while ((match = spaced.exec(line)) !== null) {

        add(
          match[1] + "." + match[2],
          true
        );
      }
    }

    return [...found.values()];
  }

  // =====================================
  // AFFICHAGE DES PRIX DETECTES
  // =====================================

  function renderPrices(prices, isCurrent) {

    results.replaceChildren();

    const heading = document.createElement("p");

    heading.textContent =
      "Comparez les prix avec la photo et choisissez le carburant :";

    results.appendChild(heading);

    for (const item of prices) {

      const row = document.createElement("div");

      row.className = "searchItem";

      const label = document.createElement("strong");

      label.textContent = item.price + " CHF/L ?";

      row.appendChild(label);

      const info = document.createElement("p");

      info.className = "small";

      info.textContent = item.inferred
        ? "Separateur decimal reconstitue. A verifier."
        : "Prix potentiel. A verifier sur la photo.";

      row.appendChild(info);

      const select = document.createElement("select");

      const options = [

        ["", "Choisir le carburant"],
        ["price95", "Essence SP95"],
        ["price98", "Essence SP98"],
        ["priceDiesel", "Diesel"]

      ];

      for (const [value, name] of options) {

        const option = document.createElement("option");

        option.value = value;
        option.textContent = name;

        select.appendChild(option);
      }

      row.appendChild(select);

      const apply = document.createElement("button");

      apply.type = "button";

      apply.textContent = "Utiliser ce prix";

      apply.onclick = () => {

        if (!isCurrent() || saving) return;

        if (!select.value) {

          status.textContent =
            "Choisissez d'abord le carburant.";

          return;
        }

        const target = get(select.value);

        if (
          target.value &&
          !confirm("Remplacer le prix deja saisi ?")
        ) return;

        target.value = item.price;

        status.textContent =
          "Prix ajoute au formulaire. Verifiez-le.";
      };

      row.appendChild(apply);

      results.appendChild(row);
    }
  }

  // =====================================
  // ANALYSE MULTIPLE DE LA PHOTO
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

    const stationId = selectedStation.id;

    resetOCR();

    const token = generation;

    busy = true;

    get("ocrCamera").disabled = true;
    get("ocrGallery").disabled = true;

    previewUrl = URL.createObjectURL(image);

    preview.src = previewUrl;
    preview.hidden = false;

    let worker = null;

    let activePass = "";

    const isCurrent = () =>

      generation === token &&
      selectedStation &&
      selectedStation.id === stationId &&
      currentPage === "Station";

    try {

      status.textContent =
        "Preparation de la photo...";

      const img = await loadImage(previewUrl);

      if (!isCurrent()) return;

      status.textContent =
        "Chargement du moteur OCR...";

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
                activePass + " : " +
                Math.round(message.progress * 100) +
                " %";
            }
          }
        }
      );

      const modes = [

        {
          mode: "original",
          name: "Photo originale",
          psm: "11",
          digits: false
        },

        {
          mode: "contrast",
          name: "Contraste renforce",
          psm: "11",
          digits: true
        },

        {
          mode: "red",
          name: "Filtre LED rouges",
          psm: "6",
          digits: true
        },

        {
          mode: "inverse",
          name: "Contraste inverse",
          psm: "11",
          digits: true
        },

        {
          mode: "bright",
          name: "Chiffres lumineux",
          psm: "6",
          digits: true
        }

      ];

      const detected = new Map();

      for (let i = 0; i < modes.length; i++) {

        if (!isCurrent()) return;

        const config = modes[i];

        activePass =
          "Analyse " + (i + 1) +
          "/" + modes.length +
          " - " + config.name;

        status.textContent = activePass;

        const canvas = prepareImage(
          img,
          config.mode
        );

        try {

          await worker.setParameters({

            tessedit_pageseg_mode: config.psm,

            tessedit_char_whitelist:
              config.digits
                ? "0123456789.,"
                : ""

          });

          const response =
            await worker.recognize(canvas);

          if (!isCurrent()) return;

          const text = response.data.text || "";

          debug.textContent +=
            "\n--- " + config.name + " ---\n" +
            (text.trim() || "[Aucun texte]") +
            "\n";

          const prices = extractPrices(text);

          for (const item of prices) {

            const previous = detected.get(item.price);

            if (!previous) {

              detected.set(item.price, {
                ...item,
                count: 1
              });

            } else {

              previous.count++;

              previous.inferred =
                previous.inferred && item.inferred;
            }
          }

        } finally {

          canvas.width = 1;
          canvas.height = 1;
        }
      }

      if (!isCurrent()) return;

      const prices = [...detected.values()];

      prices.sort((a, b) =>
        b.count - a.count ||
        Number(a.inferred) - Number(b.inferred)
      );

      if (!prices.length) {

        status.textContent =
          "Aucun prix reconnu apres 5 analyses. " +
          "Essayez une photo plus proche ou consultez le diagnostic.";

        return;
      }

      status.textContent =
        prices.length +
        " prix potentiel(s) detecte(s). " +
        "Verification manuelle obligatoire.";

      renderPrices(prices, isCurrent);

    } catch (error) {

      if (isCurrent()) {

        status.textContent =
          "Analyse impossible : " + error.message;
      }

    } finally {

      try {

        if (worker) {
          await worker.terminate();
        }

      } catch (error) {

        console.error(error);

      } finally {

        busy = false;

        get("ocrCamera").disabled = false;

        get("ocrGallery").disabled = false;
      }
    }
  };

})();
