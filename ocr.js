
(() => {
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
      style="width:100%;max-height:280px;
      object-fit:contain;margin-top:12px;
      border-radius:10px;">

    <p id="ocrStatus" class="small"
      role="status"></p>

    <div id="ocrResults"></div>

    <p class="small">
      Vérifiez les prix reconnus avant
      de les enregistrer.
    </p>
  `;

  form.before(panel);

  const get = id => document.getElementById(id);

  const file = get("ocrFile");
  const status = get("ocrStatus");
  const preview = get("ocrPreview");
  const results = get("ocrResults");

  let busy = false;
  let previewUrl = null;
  let library = null;

  function loadOCR() {
    if (window.Tesseract) {
      return Promise.resolve();
    }

    if (!library) {
      library = new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src =
          "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";

        script.onload = resolve;

        script.onerror = () => {
          library = null;
          script.remove();
          reject(new Error("Moteur OCR indisponible."));
        };

        document.head.appendChild(script);
      });
    }

    return library;
  }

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
    results.replaceChildren();
    status.textContent = "";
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

  file.onchange = async () => {
    const image = file.files[0];

    if (!image || busy || saving || !selectedStation) {
      return;
    }

    if (image.size > 20 * 1024 * 1024) {
      status.textContent = "Photo trop volumineuse (20 Mo maximum).";
      return;
    }

    const stationId = selectedStation.id;

    resetOCR();

    busy = true;

    get("ocrCamera").disabled = true;
    get("ocrGallery").disabled = true;

    previewUrl = URL.createObjectURL(image);
    preview.src = previewUrl;
    preview.hidden = false;

    let worker = null;

    const isCurrent = () =>
      selectedStation &&
      selectedStation.id === stationId &&
      currentPage === "Station";

    try {
      status.textContent = "Chargement du moteur OCR...";

      await loadOCR();

      worker = await Tesseract.createWorker("eng", 1, {
        logger: message => {
          if (
            isCurrent() &&
            message.status === "recognizing text"
          ) {
            status.textContent =
              "Analyse : " +
              Math.round(message.progress * 100) +
              " %";
          }
        }
      });

      const response = await worker.recognize(image);

      if (!isCurrent()) return;

      const text = response.data.text;

      const matches = text.match(
        /\b[0-5][.,]\s?\d{2,3}\b/g
      ) || [];

      const prices = [...new Set(
        matches.map(value =>
          Number(
            value.replace(",", ".")
                 .replace(/\s/g, "")
          )
        ).filter(value =>
          value >= 0.5 && value <= 5
        ).map(value => value.toFixed(3))
      )];

      if (!prices.length) {
        status.textContent =
          "Aucun prix reconnu. Réessayez ou utilisez la saisie manuelle.";
        return;
      }

      status.textContent =
        prices.length +
        " prix potentiel(s) détecté(s).";

      const heading = document.createElement("p");

      heading.textContent =
        "Associez chaque prix au bon carburant :";

      results.appendChild(heading);

      for (const price of prices) {
        const row = document.createElement("div");

        row.className = "searchItem";

        const label = document.createElement("strong");

        label.textContent = price + " CHF/L";

        row.appendChild(label);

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
            !confirm("Remplacer le prix déjà saisi ?")
          ) return;

          target.value = price;

          status.textContent =
            "Prix ajouté au formulaire. Vérifiez-le.";
        };

        row.appendChild(apply);
        results.appendChild(row);
      }

    } catch (error) {
      if (isCurrent()) {
        status.textContent =
          "Analyse impossible : " + error.message;
      }

    } finally {
      try {
        if (worker) await worker.terminate();
      } finally {
        busy = false;

        get("ocrCamera").disabled = false;
        get("ocrGallery").disabled = false;
      }
    }
  };
})();
