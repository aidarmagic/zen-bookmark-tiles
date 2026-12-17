// ==UserScript==
// @name           Zen Bookmark Tiles
// @description    Bookmark tiles in the Zen sidebar, a separate set for every space
// @version        1.11.0
// @include        chrome://browser/content/browser.xhtml
// ==/UserScript==

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Константы. Всё, что можно менять без about:config, лежит здесь.
  // ---------------------------------------------------------------------------
  const DEFAULT_FOLDER = "Zen Tiles"; // имя папки закладок по умолчанию
  const PREF_BRANCH = "zen.bookmark-tiles.";
  const DEFAULT_GAP = 6; // отступ между плитками, px
  const MAX_GAP = 24;
  const DEFAULT_LIFT = 6; // на сколько поднять блок пространства, px
  const MAX_LIFT = 20;
  const DEFAULTS = {
    folder: DEFAULT_FOLDER, // строка: имя папки
    "open-existing": false, // переключаться на уже открытую вкладку
    "hide-essentials": true, // прятать штатные Essentials
    "ctrl-d-to-tiles": true, // Ctrl+D сразу предлагает папку плиток
    "per-space": true, // у каждого пространства свой набор плиток
    gap: String(DEFAULT_GAP), // отступ между плитками, px
    lift: String(DEFAULT_LIFT), // подъём блока пространства, px
  };
  const SPACE_MAP_PREF = PREF_BRANCH + "space-folders";
  const ACTIVE_SPACE_PREF = "zen.workspaces.active";
  const SAVED_LOCATION_PREF = PREF_BRANCH + "saved-default-location";
  const SPACE_EVENTS = [
    "ZenWorkspacesUIUpdate",
    "ZenWorkspaceDataChanged",
    "AfterWorkspacesSessionRestore",
  ];
  const DEFAULT_LOCATION_PREF = "browser.bookmarks.defaultLocation";
  const CONTAINER_ID = "zen-bookmark-tiles";
  const POPUP_ID = "zen-bookmark-tiles-context";
  const ROOT_ATTR = "zen-bookmark-tiles-hide-essentials";
  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const BLOCKED_SCHEMES = ["javascript", "data"];
  const LOG = "[zen-bookmark-tiles]";

  if (window.location.href !== "chrome://browser/content/browser.xhtml") {
    return;
  }
  if (window.__zenBookmarkTiles) {
    return; // уже запущен в этом окне
  }
  // Объект, а не флаг: через него окна договариваются, кто создаёт папки
  const api = { ready: false, createSpaceFolders: null };
  window.__zenBookmarkTiles = api;

  const warn = (...args) => console.warn(LOG, ...args);

  // ---------------------------------------------------------------------------
  // Тексты интерфейса: русский для русского Zen, иначе английский
  // ---------------------------------------------------------------------------
  const STRINGS = {
    en: {
      open: "Open",
      openBackground: "Open in Background Tab",
      rename: "Rename",
      renameTitle: "Rename tile",
      renameLabel: "Name:",
      changeUrl: "Change Address",
      changeUrlLabel: "Page address:",
      badUrl: "This address is not valid.",
      remove: "Remove from Tiles",
      addCurrent: "Add Current Page",
      addFromBookmarks: "Add from Bookmarks",
      noBookmarks: "No bookmarks yet",
      empty: "Drop a tab here, or right-click to pick a bookmark",
      storedIn: "Tiles are stored in the bookmarks folder",
      space: "Space",
      toolbar: "Bookmarks Toolbar",
      menu: "Bookmarks Menu",
      unfiled: "Other Bookmarks",
      mobile: "Mobile Bookmarks",
      untitled: "Untitled",
    },
    ru: {
      open: "Открыть",
      openBackground: "Открыть в фоновой вкладке",
      rename: "Переименовать",
      renameTitle: "Переименовать плитку",
      renameLabel: "Название:",
      changeUrl: "Изменить адрес",
      changeUrlLabel: "Адрес страницы:",
      badUrl: "Некорректный адрес.",
      remove: "Удалить из плиток",
      addCurrent: "Добавить текущую страницу",
      addFromBookmarks: "Добавить из закладок",
      noBookmarks: "Закладок пока нет",
      empty: "Перетащите сюда вкладку или выберите закладку по правому клику",
      storedIn: "Плитки хранятся в папке закладок",
      space: "Пространство",
      toolbar: "Панель закладок",
      menu: "Меню закладок",
      unfiled: "Другие закладки",
      mobile: "Мобильные закладки",
      untitled: "Без названия",
    },
  };
  let T = STRINGS.en;
  try {
    if (/^ru\b/i.test(Services.locale.appLocaleAsBCP47)) {
      T = STRINGS.ru;
    }
  } catch (e) {}

  // ---------------------------------------------------------------------------
  // Доступ к внутренним API
  // ---------------------------------------------------------------------------
  function getPlaces() {
    try {
      if (typeof PlacesUtils !== "undefined" && PlacesUtils?.bookmarks) {
        return PlacesUtils;
      }
    } catch (e) {}
    try {
      return ChromeUtils.importESModule(
        "resource://gre/modules/PlacesUtils.sys.mjs"
      ).PlacesUtils;
    } catch (e) {
      warn("PlacesUtils недоступен:", e);
      return null;
    }
  }

  function getPref(name) {
    const full = PREF_BRANCH + name;
    const def = DEFAULTS[name];
    try {
      const prefs = Services.prefs;
      switch (prefs.getPrefType(full)) {
        case prefs.PREF_BOOL:
          return prefs.getBoolPref(full);
        case prefs.PREF_INT:
          return prefs.getIntPref(full);
        case prefs.PREF_STRING: {
          const value = prefs.getStringPref(full);
          if (typeof def === "boolean") {
            return value === "true";
          }
          if (typeof def === "number") {
            return parseInt(value, 10) || def;
          }
          return value;
        }
      }
    } catch (e) {
      warn("не удалось прочитать настройку", full, e);
    }
    return def;
  }

  // ---------------------------------------------------------------------------
  // Состояние
  // ---------------------------------------------------------------------------
  const state = {
    places: null,
    container: null,
    grid: null,
    popup: null,
    folderGuid: null,
    tiles: [], // [{ guid, title, url }]
    generation: 0,
    refreshTimer: null,
    contextTile: null,
    placesListener: null,
    progressListener: null,
    prefObserver: null,
  };

  // ---------------------------------------------------------------------------
  // Утилиты
  // ---------------------------------------------------------------------------
  function normalizeUrl(url) {
    if (!url) {
      return "";
    }
    try {
      const parsed = new URL(url);
      parsed.hash = "";
      return parsed.href.replace(/\/$/, "");
    } catch (e) {
      return String(url);
    }
  }

  // Ключ для поиска дублей. Часть после # сохраняем: у веб-приложений по ней
  // различаются разные страницы.
  function urlKey(url) {
    try {
      return new URL(url).href;
    } catch (e) {
      return String(url || "");
    }
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "") || url;
    } catch (e) {
      return url || "";
    }
  }

  // Цвет заглушки: детерминированно по домену
  function colorFor(url) {
    const host = hostOf(url);
    let hash = 0;
    for (let i = 0; i < host.length; i++) {
      hash = (hash * 31 + host.charCodeAt(i)) >>> 0;
    }
    return `hsl(${hash % 360} 55% 45%)`;
  }

  function letterFor(tile) {
    const source = (tile.title || hostOf(tile.url) || "?").trim();
    const first = Array.from(source)[0] || "?";
    return first.toUpperCase();
  }

  function html(tag, className) {
    const el = document.createElementNS(HTML_NS, tag);
    if (className) {
      el.className = className;
    }
    return el;
  }

  // ---------------------------------------------------------------------------
  // Чтение закладок
  // ---------------------------------------------------------------------------
  async function findFolderGuid(name) {
    const db = await state.places.promiseDBConnection();
    const rows = await db.executeCached(
      `SELECT guid FROM moz_bookmarks
       WHERE type = 2 AND title = :title
       ORDER BY dateAdded ASC LIMIT 1`,
      { title: name }
    );
    return rows.length ? rows[0].getResultByName("guid") : null;
  }

  async function ensureFolder() {
    const name = String(getPref("folder") || DEFAULT_FOLDER);
    let guid = null;
    try {
      guid = await findFolderGuid(name);
    } catch (e) {
      warn("не удалось найти папку закладок:", e);
    }
    if (guid) {
      return guid;
    }
    try {
      const bookmarks = state.places.bookmarks;
      const folder = await bookmarks.insert({
        parentGuid: bookmarks.menuGuid,
        type: bookmarks.TYPE_FOLDER,
        title: name,
      });
      return folder.guid;
    } catch (e) {
      warn(`не удалось создать папку «${name}»:`, e);
      return null;
    }
  }

  function toTiles(nodes) {
    return (nodes || [])
      .filter(node => node.uri && node.type === state.places.TYPE_X_MOZ_PLACE)
      .map(node => ({
        guid: node.guid,
        title: node.title || "",
        url: node.uri,
        index: node.index, // позиция закладки в папке
      }));
  }

  // Приватное или отдельное (несинхронизируемое) окно: Zen создаёт в нём
  // временное пространство, папку для него заводить нельзя
  function isTemporaryWindow() {
    try {
      return !!window.gZenWorkspaces?.privateWindowOrDisabled;
    } catch (e) {
      return false;
    }
  }

  // Все пространства Zen: [{ uuid, name, containerTabId }]
  function getSpaces() {
    try {
      const list = window.gZenWorkspaces.getWorkspaces(isTemporaryWindow());
      return (list || []).map((space, index) => ({
        uuid: space.uuid,
        name: String(space.name || "").trim() || `${T.space} ${index + 1}`,
        containerTabId: Number(space.containerTabId) || 0,
      }));
    } catch (e) {
      return [];
    }
  }

  // Активное пространство или null, если пространств нет. Во временном окне
  // показываем плитки пространства, которое было активным в обычном окне.
  function getActiveSpace() {
    try {
      const workspaces = window.gZenWorkspaces;
      if (!getPref("per-space") || !workspaces?.workspaceEnabled) {
        return null;
      }
      const spaces = getSpaces();
      if (isTemporaryWindow()) {
        const uuid = Services.prefs.getStringPref(ACTIVE_SPACE_PREF, "");
        return spaces.find(s => s.uuid === uuid) || spaces[0] || null;
      }
      return spaces.find(s => s.uuid === workspaces.activeWorkspace) || null;
    } catch (e) {
      return null;
    }
  }

  // Соответствие «пространство → папка плиток»: { uuid: guid папки }
  function readSpaceMap() {
    try {
      const raw = Services.prefs.getStringPref(SPACE_MAP_PREF, "{}");
      const map = JSON.parse(raw);
      return map && typeof map === "object" ? map : {};
    } catch (e) {
      return {};
    }
  }

  function writeSpaceMap(map) {
    try {
      Services.prefs.setStringPref(SPACE_MAP_PREF, JSON.stringify(map));
    } catch (e) {
      warn("не удалось сохранить папки пространств:", e);
    }
  }

  // ---------------------------------------------------------------------------
  // Первый запуск: перенос закреплённого в плитки
  // ---------------------------------------------------------------------------
  // Адрес закреплённой вкладки: тот, на котором её закрепили. Вкладка может
  // быть ещё не загружена, тогда адрес берём из данных сессии.
  function pinnedTabUrl(tab) {
    const initial = tab._zenPinnedInitialState?.entry?.url;
    if (initial) {
      return initial;
    }
    const current = tab.linkedBrowser?.currentURI?.spec;
    if (current && current !== "about:blank") {
      return current;
    }
    try {
      const data = JSON.parse(SessionStore.getTabState(tab));
      return data.entries?.[(data.index || 1) - 1]?.url || "";
    } catch (e) {
      return "";
    }
  }

  // Что показать плитками в новом для мода пространстве: видимые в нём
  // Essentials, его закреплённые вкладки и закладки, которые Zen привязал
  // к этому пространству. Сами вкладки и закладки остаются как были.
  async function collectPages(space, spaces) {
    const pages = [];
    const known = new Set();
    const add = (url, title) => {
      let scheme;
      try {
        scheme = Services.io.newURI(url).scheme;
      } catch (e) {
        return;
      }
      const key = urlKey(url);
      if (
        [...BLOCKED_SCHEMES, "place", "blob"].includes(scheme) ||
        /^about:(blank|newtab|home|privatebrowsing)/.test(url) ||
        known.has(key)
      ) {
        return;
      }
      known.add(key);
      pages.push({ url, title: title || hostOf(url) });
    };

    const tabs = Array.from(window.gZenWorkspaces.allStoredTabs || []).filter(
      tab =>
        tab.pinned &&
        !tab.closing &&
        !tab.hasAttribute("zen-empty-tab") &&
        !tab.hasAttribute("zen-glance-tab")
    );
    const perContainer = !!window.gZenWorkspaces.containerSpecificEssentials;
    const isVisibleEssential = tab => {
      if (!perContainer) {
        return true;
      }
      const container = parseInt(tab.getAttribute("usercontextid"), 10) || 0;
      return space.containerTabId
        ? container === space.containerTabId
        : !container || !spaces.some(s => s.containerTabId === container);
    };
    const isEssential = tab => tab.hasAttribute("zen-essential");
    const chosen = [
      ...tabs.filter(tab => isEssential(tab) && isVisibleEssential(tab)),
      ...tabs.filter(
        tab =>
          !isEssential(tab) &&
          tab.getAttribute("zen-workspace-id") === space.uuid
      ),
    ];
    for (const tab of chosen) {
      add(pinnedTabUrl(tab), tab.zenStaticLabel || tab.label);
    }

    try {
      const bySpace =
        await window.ZenWorkspaceBookmarksStorage?.getBookmarkGuidsByWorkspace();
      for (const guid of bySpace?.[space.uuid] || []) {
        const bookmark = await state.places.bookmarks.fetch(guid);
        if (bookmark?.url) {
          add(bookmark.url.href, bookmark.title);
        }
      }
    } catch (e) {
      warn("не удалось прочитать закладки пространства:", e);
    }
    return pages;
  }

  const isFolder = node =>
    node.type === state.places.TYPE_X_MOZ_PLACE_CONTAINER;

  // Папка плиток пространства среди подпапок общей папки: сначала по
  // сохранённой связи, потом по названию (например, после переноса закладок
  // на новую систему). Папки, занятые другими существующими пространствами,
  // не берём.
  function matchSpaceFolder(children, space, spaces, map) {
    const alive = new Set(spaces.map(s => s.uuid));
    const taken = new Set(
      Object.entries(map)
        .filter(([uuid]) => uuid !== space.uuid && alive.has(uuid))
        .map(([, guid]) => guid)
    );
    return (
      children.find(n => isFolder(n) && n.guid === map[space.uuid]) ||
      children.find(
        n => isFolder(n) && n.title === space.name && !taken.has(n.guid)
      ) ||
      null
    );
  }

  // Заводит папки всем пространствам, у которых их ещё нет, и подгоняет
  // названия. Выполняется в одном окне и строго по очереди, поэтому несколько
  // окон не создадут одно и то же дважды.
  function createSpaceFolders(spaces, pagesBySpace) {
    const job = async () => {
      const bookmarks = state.places.bookmarks;
      const rootGuid = await ensureFolder();
      if (!rootGuid) {
        return;
      }
      for (const space of spaces) {
        const tree = await state.places.promiseBookmarksTree(rootGuid);
        const map = readSpaceMap();
        const folder = matchSpaceFolder(
          tree?.children || [],
          space,
          spaces,
          map
        );
        let guid = folder?.guid;
        if (folder) {
          if (folder.title !== space.name) {
            // Пространство переименовали: папка называется так же
            await bookmarks.update({ guid, title: space.name });
          }
        } else {
          // Связь есть, а папки нет: её удалил человек, заново не наполняем
          const pages = map[space.uuid] ? [] : pagesBySpace[space.uuid] || [];
          // Папка и плитки записываются одной операцией: прерванный первый
          // запуск не оставит полупустую папку
          const [created] = await bookmarks.insertTree({
            guid: rootGuid,
            children: [
              {
                type: bookmarks.TYPE_FOLDER,
                title: space.name,
                children: pages.map(({ url, title }) => ({ url, title })),
              },
            ],
          });
          guid = created.guid;
        }
        if (map[space.uuid] !== guid) {
          map[space.uuid] = guid;
          writeSpaceMap(map);
        }
      }
    };
    const result = (state.folderChain || Promise.resolve()).then(job);
    state.folderChain = result.catch(() => {});
    return result;
  }

  // Окно, которое создаёт папки: самое старое из обычных окон с модом
  function leaderApi() {
    try {
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        const other = win.__zenBookmarkTiles;
        if (!win.closed && other?.ready && other.createSpaceFolders) {
          return other;
        }
      }
    } catch (e) {}
    return api;
  }

  // Находит папку плиток текущего пространства и читает её закладки.
  // У каждого пространства своя подпапка внутри общей папки «Zen Tiles».
  async function resolveTiles() {
    const bookmarks = state.places.bookmarks;
    const space = getActiveSpace();
    const temporary = isTemporaryWindow();
    // Временное окно ничего не создаёт, только показывает готовое
    const rootGuid = temporary
      ? await findFolderGuid(String(getPref("folder") || DEFAULT_FOLDER))
      : await ensureFolder();
    if (!rootGuid) {
      return { folderGuid: null, tiles: [], maxCount: 0 };
    }
    let tree = await state.places.promiseBookmarksTree(rootGuid);
    let children = tree?.children || [];
    if (!space) {
      // Пространств нет или режим выключен: плитки лежат прямо в общей папке
      const all = toTiles(children);
      return { folderGuid: rootGuid, tiles: all, maxCount: all.length };
    }

    const spaces = getSpaces();
    let map = readSpaceMap();
    if (!temporary) {
      const outdated = spaces.filter(s => {
        const found = matchSpaceFolder(children, s, spaces, map);
        return !found || found.guid !== map[s.uuid] || found.title !== s.name;
      });
      if (outdated.length) {
        const pagesBySpace = {};
        for (const s of outdated) {
          pagesBySpace[s.uuid] = await collectPages(s, spaces);
        }
        await leaderApi().createSpaceFolders(spaces, pagesBySpace);
        tree = await state.places.promiseBookmarksTree(rootGuid);
        children = tree?.children || [];
        map = readSpaceMap();
      }
    }
    const folder = matchSpaceFolder(children, space, spaces, map);
    if (!folder) {
      return { folderGuid: null, tiles: [], maxCount: 0 };
    }
    const folderGuid = folder.guid;
    let nodes = folder.children || [];

    // Закладки, лежащие прямо в общей папке (например, от прошлых версий
    // мода), переносим в папку текущего пространства
    const loose = temporary ? [] : children.filter(n => !isFolder(n) && n.uri);
    for (const node of loose) {
      await bookmarks.update({
        guid: node.guid,
        parentGuid: folderGuid,
        index: bookmarks.DEFAULT_INDEX,
      });
    }
    if (loose.length) {
      const fresh = await state.places.promiseBookmarksTree(folderGuid);
      nodes = fresh?.children || [];
    }
    const tiles = toTiles(nodes);

    // Сколько плиток в самом полном пространстве: по нему считается ширина
    // плитки, чтобы она была одинаковой во всех пространствах. Папки
    // удалённых пространств не учитываются.
    let maxCount = tiles.length;
    const guids = new Set(spaces.map(s => map[s.uuid]));
    for (const node of children) {
      if (isFolder(node) && guids.has(node.guid) && node.guid !== folderGuid) {
        maxCount = Math.max(maxCount, toTiles(node.children).length);
      }
    }
    return { folderGuid, tiles, maxCount };
  }

  // Сетка стоит сразу под заголовком (названием) текущего пространства.
  // У каждого пространства в Zen свой элемент <zen-workspace>, поэтому при
  // переключении блок переезжает в элемент нового пространства. Если
  // заголовка нет (пространства выключены, другая версия Zen), блок
  // остаётся на месте Essentials.
  function placeContainer() {
    const container = state.container;
    if (!container) {
      return;
    }
    try {
      let indicator = null;
      try {
        const space = window.gZenWorkspaces?.activeWorkspaceElement;
        indicator =
          space?.indicator ||
          space?.querySelector?.(".zen-current-workspace-indicator") ||
          null;
      } catch (e) {}
      if (indicator?.parentNode) {
        if (indicator.nextElementSibling !== container) {
          indicator.after(container);
        }
        return;
      }
      const essentials =
        state.essentials?.isConnected
          ? state.essentials
          : document.getElementById("zen-essentials");
      if (essentials?.parentNode && essentials.previousElementSibling !== container) {
        essentials.parentNode.insertBefore(container, essentials);
      }
    } catch (e) {
      warn("не удалось разместить сетку:", e);
    }
  }

  // Обновления идут строго по очереди
  function refresh() {
    state.refreshChain = (state.refreshChain || Promise.resolve()).then(
      async () => {
        try {
          placeContainer();
          let shownSpace = "";
          try {
            shownSpace = window.gZenWorkspaces?.activeWorkspace || "";
          } catch (e) {}
          const { folderGuid, tiles, maxCount } = await resolveTiles();
          state.shownSpace = shownSpace;
          state.folderGuid = folderGuid;
          state.tiles = tiles;
          // Число колонок, под которое считается ширина плитки (см. CSS)
          state.container?.style.setProperty(
            "--zbt-cols",
            String(Math.max(1, maxCount || 0))
          );
          syncDefaultLocation();
          placeContainer();
          render();
        } catch (e) {
          warn("не удалось обновить плитки:", e);
        }
      }
    );
    return state.refreshChain;
  }

  // Папка, которую Zen предлагает в окне Ctrl+D, хранится в настройке
  // браузера как guid. Держим в ней папку плиток, а прежнее значение
  // запоминаем и возвращаем, когда настройку ctrl-d-to-tiles выключают.
  function syncDefaultLocation() {
    try {
      const prefs = Services.prefs;
      const saved = prefs.prefHasUserValue(SAVED_LOCATION_PREF);
      if (!getPref("ctrl-d-to-tiles")) {
        if (saved) {
          const previous = prefs.getStringPref(SAVED_LOCATION_PREF);
          prefs.clearUserPref(SAVED_LOCATION_PREF);
          prefs.setCharPref(DEFAULT_LOCATION_PREF, previous);
        }
        return;
      }
      if (!state.folderGuid) {
        return;
      }
      const current = prefs.getCharPref(DEFAULT_LOCATION_PREF, "toolbar");
      if (current !== state.folderGuid) {
        if (!saved) {
          const ours = Object.values(readSpaceMap()).includes(current);
          prefs.setStringPref(SAVED_LOCATION_PREF, ours ? "toolbar" : current);
        }
        prefs.setCharPref(DEFAULT_LOCATION_PREF, state.folderGuid);
      }
    } catch (e) {
      warn("не удалось назначить папку по умолчанию для Ctrl+D:", e);
    }
  }

  function scheduleRefresh(delay = 150) {
    clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(refresh, delay);
  }

  // ---------------------------------------------------------------------------
  // Рендер
  // ---------------------------------------------------------------------------
  function render() {
    const grid = state.grid;
    if (!grid) {
      return;
    }
    const fragment = document.createDocumentFragment();

    if (!state.tiles.length) {
      const empty = html("div", "zbt-empty");
      const name = String(getPref("folder") || DEFAULT_FOLDER);
      empty.textContent = T.empty;
      empty.setAttribute("title", `${T.storedIn}: ${name}`);
      fragment.appendChild(empty);
    }

    for (const tile of state.tiles) {
      fragment.appendChild(createTile(tile));
    }
    grid.replaceChildren(fragment);
    updateHighlight();
  }

  function createTile(tile) {
    const el = html("div", "zbt-tile");
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("draggable", "true"); // плитки можно переставлять
    el.setAttribute("title", `${tile.title || hostOf(tile.url)}\n${tile.url}`);
    el.dataset.guid = tile.guid;
    el.dataset.url = normalizeUrl(tile.url);

    const icon = html("div", "zbt-icon");
    const fallback = html("span", "zbt-letter");
    fallback.textContent = letterFor(tile);
    fallback.style.backgroundColor = colorFor(tile.url);
    icon.appendChild(fallback);

    // Подписи нет: название и адрес видны во всплывающей подсказке
    el.setAttribute("aria-label", tile.title || hostOf(tile.url));
    el.append(icon);
    loadFavicon(tile, icon);
    return el;
  }

  async function loadFavicon(tile, iconBox) {
    try {
      const uri = Services.io.newURI(tile.url);
      const size = Math.round(16 * (window.devicePixelRatio || 1));
      const favicon = await state.places.favicons.getFaviconForPage(uri, size);
      const src = favicon?.dataURI?.spec;
      if (!src || !iconBox.isConnected) {
        return;
      }
      const img = html("img", "zbt-favicon");
      img.setAttribute("alt", "");
      img.addEventListener("error", () => img.remove(), { once: true });
      img.addEventListener(
        "load",
        () => iconBox.classList.add("zbt-has-favicon"),
        { once: true }
      );
      img.src = src;
      iconBox.appendChild(img);
    } catch (e) {
      // иконки нет: остаётся буква на цветном фоне
    }
  }

  function updateHighlight() {
    try {
      if (!state.grid) {
        return;
      }
      const current = normalizeUrl(gBrowser.currentURI?.spec);
      for (const el of state.grid.querySelectorAll(".zbt-tile")) {
        el.toggleAttribute("active", !!current && el.dataset.url === current);
      }
    } catch (e) {
      warn("не удалось обновить подсветку:", e);
    }
  }

  // ---------------------------------------------------------------------------
  // Открытие вкладок
  // ---------------------------------------------------------------------------
  function findOpenTab(url) {
    const target = normalizeUrl(url);
    const tabs = gBrowser.visibleTabs || gBrowser.tabs;
    for (const tab of tabs) {
      try {
        if (normalizeUrl(tab.linkedBrowser?.currentURI?.spec) === target) {
          return tab;
        }
      } catch (e) {}
    }
    return null;
  }

  function openTile(tile, inBackground) {
    try {
      const uri = Services.io.newURI(tile.url);
      if (BLOCKED_SCHEMES.includes(uri.scheme)) {
        warn("адреса", uri.scheme + ":", "из плиток не открываются");
        return;
      }

      if (!inBackground && getPref("open-existing")) {
        const existing = findOpenTab(tile.url);
        if (existing) {
          gBrowser.selectedTab = existing;
          return;
        }
      }

      const options = {
        triggeringPrincipal:
          Services.scriptSecurityManager.getSystemPrincipal(),
      };
      try {
        // Контейнер текущего пространства Zen, если он задан
        const contextId =
          window.gZenWorkspaces?.getCurrentSpaceContainerId?.();
        if (Number.isInteger(contextId) && contextId > 0) {
          options.userContextId = contextId;
        }
      } catch (e) {}

      // Без relatedToCurrent вкладка добавляется в конец обычного списка
      const tab = gBrowser.addTab(tile.url, options);
      if (!inBackground) {
        gBrowser.selectedTab = tab;
      }
    } catch (e) {
      warn("не удалось открыть вкладку:", e);
    }
  }

  // ---------------------------------------------------------------------------
  // Правка закладок
  // ---------------------------------------------------------------------------
  function ask(title, message, value) {
    const input = { value };
    const ok = Services.prompt.prompt(
      window,
      title,
      message,
      input,
      null,
      { value: false }
    );
    return ok ? String(input.value ?? "").trim() : null;
  }

  async function renameTile(tile) {
    const title = ask(T.renameTitle, T.renameLabel, tile.title);
    if (title === null || title === tile.title) {
      return;
    }
    await state.places.bookmarks.update({ guid: tile.guid, title });
  }

  async function changeTileUrl(tile) {
    let value = ask(T.changeUrl, T.changeUrlLabel, tile.url);
    if (!value || value === tile.url) {
      return;
    }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      value = "https://" + value;
    }
    let url;
    try {
      url = new URL(value);
    } catch (e) {
      Services.prompt.alert(window, T.changeUrl, T.badUrl);
      return;
    }
    await state.places.bookmarks.update({ guid: tile.guid, url });
  }

  async function removeTile(tile) {
    await state.places.bookmarks.remove(tile.guid);
  }

  async function addCurrentPage() {
    const spec = gBrowser.currentURI?.spec;
    if (!spec || !/^https?:/i.test(spec)) {
      warn("текущую страницу нельзя добавить в плитки:", spec);
      return;
    }
    await addTiles([
      { url: spec, title: gBrowser.selectedTab?.label || hostOf(spec) },
    ]);
  }

  // Добавляет страницы в папку плиток, пропуская уже существующие адреса
  async function addTiles(pages) {
    const parentGuid = state.folderGuid || (await ensureFolder());
    if (!parentGuid) {
      return;
    }
    const known = new Set(state.tiles.map(tile => urlKey(tile.url)));
    for (const page of pages) {
      let uri;
      try {
        uri = Services.io.newURI(page.url);
      } catch (e) {
        continue;
      }
      const key = urlKey(page.url);
      if (BLOCKED_SCHEMES.includes(uri.scheme) || known.has(key)) {
        continue;
      }
      known.add(key);
      await state.places.bookmarks.insert({
        parentGuid,
        url: page.url,
        title: page.title || hostOf(page.url),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Подменю «Добавить из закладок»
  // ---------------------------------------------------------------------------
  function rootLabel(guid, fallback) {
    const bookmarks = state.places.bookmarks;
    switch (guid) {
      case bookmarks.toolbarGuid:
        return T.toolbar;
      case bookmarks.menuGuid:
        return T.menu;
      case bookmarks.unfiledGuid:
        return T.unfiled;
      case bookmarks.mobileGuid:
        return T.mobile;
    }
    return fallback || T.untitled;
  }

  // Возвращает число добавленных пунктов
  function fillPickerMenu(popup, nodes, known) {
    let count = 0;
    for (const node of nodes || []) {
      if (node.guid === state.folderGuid) {
        continue; // сама папка плиток
      }
      if (node.type === state.places.TYPE_X_MOZ_PLACE_CONTAINER) {
        const menu = document.createXULElement("menu");
        menu.className = "menu-iconic bookmark-item";
        menu.setAttribute("container", "true");
        menu.setAttribute("label", rootLabel(node.guid, node.title));
        const sub = document.createXULElement("menupopup");
        if (fillPickerMenu(sub, node.children, known)) {
          menu.appendChild(sub);
          popup.appendChild(menu);
          count++;
        }
      } else if (node.type === state.places.TYPE_X_MOZ_PLACE && node.uri) {
        let scheme = "";
        try {
          scheme = Services.io.newURI(node.uri).scheme;
        } catch (e) {
          continue;
        }
        if (scheme === "place" || BLOCKED_SCHEMES.includes(scheme)) {
          continue;
        }
        const item = document.createXULElement("menuitem");
        item.className = "menuitem-iconic bookmark-item";
        item.setAttribute("label", node.title || node.uri);
        item.setAttribute("tooltiptext", node.uri);
        item.setAttribute("image", "page-icon:" + node.uri);
        if (known.has(urlKey(node.uri))) {
          item.setAttribute("disabled", "true"); // уже есть в плитках
        }
        item._zbtBookmark = { url: node.uri, title: node.title || "" };
        popup.appendChild(item);
        count++;
      }
    }
    return count;
  }

  async function rebuildPicker() {
    const popup = state.pickerPopup;
    if (!popup) {
      return;
    }
    popup.replaceChildren();
    let count = 0;
    try {
      const tree = await state.places.promiseBookmarksTree("");
      const known = new Set(state.tiles.map(tile => urlKey(tile.url)));
      count = fillPickerMenu(popup, tree?.children, known);
    } catch (e) {
      warn("не удалось прочитать список закладок:", e);
    }
    if (!count) {
      const empty = document.createXULElement("menuitem");
      empty.setAttribute("label", T.noBookmarks);
      empty.setAttribute("disabled", "true");
      popup.appendChild(empty);
    }
  }

  // ---------------------------------------------------------------------------
  // Перетаскивание вкладок и ссылок в сетку
  // ---------------------------------------------------------------------------
  const TAB_DROP_TYPE = "application/x-moz-tabbrowser-tab";
  const TILE_DRAG_TYPE = "application/x-zen-bookmark-tile";
  const DROP_TYPES = [
    TAB_DROP_TYPE,
    "text/x-moz-place",
    "text/x-moz-url",
    "text/uri-list",
  ];

  function canAcceptDrag(dt) {
    try {
      return DROP_TYPES.some(type => dt.types.includes(type));
    } catch (e) {
      return false;
    }
  }

  function pagesFromDrop(dt) {
    const pages = [];
    try {
      if (dt.types.includes(TAB_DROP_TYPE)) {
        const tabs = new Set();
        for (let i = 0; i < dt.mozItemCount; i++) {
          const tab = dt.mozGetDataAt(TAB_DROP_TYPE, i);
          if (tab?.linkedBrowser) {
            tabs.add(tab);
          }
        }
        // Перетаскивают одну из нескольких выделенных вкладок: берём все
        const first = [...tabs][0];
        if (first?.multiselected && first.ownerGlobal?.gBrowser) {
          for (const tab of first.ownerGlobal.gBrowser.selectedTabs) {
            tabs.add(tab);
          }
        }
        for (const tab of tabs) {
          pages.push({
            url: tab.linkedBrowser.currentURI?.spec,
            title: tab.label,
          });
        }
      } else if (dt.types.includes("text/x-moz-place")) {
        const data = JSON.parse(dt.getData("text/x-moz-place"));
        for (const node of Array.isArray(data) ? data : [data]) {
          if (node?.uri) {
            pages.push({ url: node.uri, title: node.title || "" });
          }
        }
      } else if (dt.types.includes("text/x-moz-url")) {
        const lines = dt.getData("text/x-moz-url").split("\n");
        for (let i = 0; i < lines.length; i += 2) {
          if (lines[i]) {
            pages.push({ url: lines[i].trim(), title: lines[i + 1] || "" });
          }
        }
      } else {
        for (const line of dt.getData("text/uri-list").split("\n")) {
          const url = line.trim();
          if (url && !url.startsWith("#")) {
            pages.push({ url, title: "" });
          }
        }
      }
    } catch (e) {
      warn("не удалось разобрать перетаскиваемые данные:", e);
    }
    return pages.filter(page => page.url);
  }

  function attachDropEvents(container) {
    const setTarget = on => container.toggleAttribute("drop-target", on);

    // --- Перестановка плиток внутри сетки ---
    const isTileDrag = dt => {
      try {
        return dt.types.includes(TILE_DRAG_TYPE);
      } catch (e) {
        return false;
      }
    };
    const clearMarks = () => {
      for (const el of container.querySelectorAll("[drop-before],[drop-after]")) {
        el.removeAttribute("drop-before");
        el.removeAttribute("drop-after");
      }
    };
    // Плитка под курсором и сторона, с которой встанет перетаскиваемая
    const dropPosition = event => {
      const el = event.target?.closest?.(".zbt-tile");
      if (!el) {
        return null;
      }
      const rect = el.getBoundingClientRect();
      const before = event.clientX < rect.left + rect.width / 2;
      return { el, before };
    };

    container.addEventListener("dragstart", event => {
      const el = event.target?.closest?.(".zbt-tile");
      const tile = tileFromEvent(event);
      if (!el || !tile) {
        return;
      }
      const dt = event.dataTransfer;
      dt.setData(TILE_DRAG_TYPE, tile.guid);
      // Заодно плитку можно бросить в список вкладок или на страницу
      dt.setData("text/x-moz-url", `${tile.url}\n${tile.title}`);
      dt.setData("text/plain", tile.url);
      dt.effectAllowed = "copyMove";
      el.setAttribute("dragging", "true");
    });

    container.addEventListener("dragend", () => {
      clearMarks();
      for (const el of container.querySelectorAll("[dragging]")) {
        el.removeAttribute("dragging");
      }
    });

    const onTileOver = event => {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      clearMarks();
      const pos = dropPosition(event);
      if (pos && !pos.el.hasAttribute("dragging")) {
        pos.el.setAttribute(pos.before ? "drop-before" : "drop-after", "true");
      }
    };

    const onTileDrop = event => {
      event.preventDefault();
      event.stopPropagation();
      const guid = event.dataTransfer.getData(TILE_DRAG_TYPE);
      const pos = dropPosition(event);
      clearMarks();
      const target = pos
        ? state.tiles.find(tile => tile.guid === pos.el.dataset.guid)
        : null;
      if (!guid || !state.folderGuid) {
        return;
      }
      if (target?.guid === guid) {
        return; // бросили на саму себя
      }
      const bookmarks = state.places.bookmarks;
      // Бросили мимо плиток: в конец. Иначе перед целевой плиткой или за ней.
      // Индекс здесь — итоговая позиция после перестановки, поэтому при
      // движении вперёд по списку он на единицу меньше.
      const dragged = state.tiles.find(tile => tile.guid === guid);
      let index = bookmarks.DEFAULT_INDEX;
      if (target) {
        index = target.index + (pos.before ? 0 : 1);
        if (dragged && dragged.index < target.index) {
          index -= 1;
        }
        if (dragged && index === dragged.index) {
          return; // позиция не меняется
        }
      }
      guarded(() =>
        bookmarks.update({ guid, parentGuid: state.folderGuid, index })
      )();
    };

    const onOver = event => {
      const dt = event.dataTransfer;
      if (dt && isTileDrag(dt)) {
        onTileOver(event);
        return;
      }
      if (!dt || !canAcceptDrag(dt)) {
        return;
      }
      // Панель вкладок не должна считать это перестановкой вкладки
      event.preventDefault();
      event.stopPropagation();
      // Эффект не "none": иначе вкладка после броска уедет в новое окно
      const allowed = dt.effectAllowed || "";
      dt.dropEffect = /copy|all|uninitialized/i.test(allowed)
        ? "copy"
        : /move/i.test(allowed)
          ? "move"
          : "link";
      setTarget(true);
    };
    container.addEventListener("dragenter", onOver);
    container.addEventListener("dragover", onOver);

    container.addEventListener("dragleave", event => {
      if (!container.contains(event.relatedTarget)) {
        setTarget(false);
      }
    });

    container.addEventListener("drop", event => {
      const dt = event.dataTransfer;
      if (dt && isTileDrag(dt)) {
        onTileDrop(event);
        return;
      }
      if (!dt || !canAcceptDrag(dt)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setTarget(false);
      guarded(addTiles)(pagesFromDrop(dt));
    });

    window.addEventListener("dragend", () => setTarget(false), true);
  }

  function guarded(fn) {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (e) {
        warn("операция с закладкой не удалась:", e);
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Контекстное меню
  // ---------------------------------------------------------------------------
  function buildPopup() {
    const popupSet = document.getElementById("mainPopupSet");
    if (!popupSet) {
      warn("не найден #mainPopupSet, контекстное меню отключено");
      return null;
    }
    const popup = document.createXULElement("menupopup");
    popup.id = POPUP_ID;

    const item = (label, handler, tileOnly = true) => {
      const el = document.createXULElement("menuitem");
      el.setAttribute("label", label);
      if (tileOnly) {
        el.setAttribute("data-tile-only", "true");
      }
      el.addEventListener("command", () => {
        const tile = state.contextTile;
        if (tileOnly && !tile) {
          return;
        }
        guarded(handler)(tile);
      });
      popup.appendChild(el);
    };

    item(T.open, tile => openTile(tile, false));
    item(T.openBackground, tile => openTile(tile, true));
    popup.appendChild(document.createXULElement("menuseparator"));
    item(T.rename, renameTile);
    item(T.changeUrl, changeTileUrl);
    item(T.remove, removeTile);
    popup.appendChild(document.createXULElement("menuseparator"));
    item(T.addCurrent, addCurrentPage, false);

    // Подменю со всеми закладками: выбранная копируется в папку плиток
    const picker = document.createXULElement("menu");
    picker.setAttribute("label", T.addFromBookmarks);
    const pickerPopup = document.createXULElement("menupopup");
    pickerPopup.addEventListener("command", event => {
      const bookmark = event.target?._zbtBookmark;
      if (bookmark) {
        guarded(addTiles)([bookmark]);
      }
    });
    picker.appendChild(pickerPopup);
    popup.appendChild(picker);
    state.pickerPopup = pickerPopup;

    popup.addEventListener("popupshowing", event => {
      if (event.target !== popup) {
        return;
      }
      const hasTile = !!state.contextTile;
      for (const el of popup.querySelectorAll("[data-tile-only]")) {
        el.disabled = !hasTile;
      }
    });

    popupSet.appendChild(popup);
    return popup;
  }

  // ---------------------------------------------------------------------------
  // События сетки
  // ---------------------------------------------------------------------------
  function tileFromEvent(event) {
    const el = event.target?.closest?.(".zbt-tile");
    if (!el) {
      return null;
    }
    return state.tiles.find(tile => tile.guid === el.dataset.guid) || null;
  }

  function attachGridEvents(container) {
    // Панель вкладок сама реагирует на клики (новая вкладка по среднему
    // и двойному клику), поэтому события дальше сетки не пускаем.
    const stop = event => event.stopPropagation();
    for (const type of ["mousedown", "mouseup", "dblclick", "dragstart"]) {
      container.addEventListener(type, stop);
    }

    container.addEventListener("click", event => {
      event.stopPropagation();
      if (event.button !== 0) {
        return;
      }
      const tile = tileFromEvent(event);
      if (tile) {
        event.preventDefault();
        openTile(tile, event.ctrlKey || event.metaKey);
      }
    });

    container.addEventListener("auxclick", event => {
      event.stopPropagation();
      if (event.button !== 1) {
        return;
      }
      const tile = tileFromEvent(event);
      if (tile) {
        event.preventDefault();
        openTile(tile, true);
      }
    });

    container.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      const tile = tileFromEvent(event);
      if (tile) {
        event.preventDefault();
        event.stopPropagation();
        openTile(tile, event.ctrlKey || event.metaKey);
      }
    });

    container.addEventListener("contextmenu", event => {
      event.preventDefault();
      event.stopPropagation();
      if (!state.popup) {
        return;
      }
      state.contextTile = tileFromEvent(event);
      const { screenX, screenY } = event;
      // Сначала собираем подменю закладок, потом показываем меню
      rebuildPicker().finally(() => {
        try {
          state.popup.openPopupAtScreen(screenX, screenY, true);
        } catch (e) {
          warn("не удалось открыть меню:", e);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Настройки
  // ---------------------------------------------------------------------------
  function applyPrefs() {
    try {
      document.documentElement.toggleAttribute(
        ROOT_ATTR,
        !!getPref("hide-essentials")
      );
      // Отступ между плитками, в пикселях. Настройка может быть строкой
      // (поле в Sine) или числом (about:config); мусор заменяем на 6.
      if (state.container) {
        let gap = parseInt(String(getPref("gap")).trim(), 10);
        if (!Number.isFinite(gap)) {
          gap = DEFAULT_GAP;
        }
        gap = Math.min(MAX_GAP, Math.max(0, gap));
        state.container.style.setProperty("--zbt-gap", gap + "px");
      }
      // Насколько поднять блок пространства (название, плитки, вкладки),
      // чтобы строка названия встала вровень с верхним краем окна страницы
      let lift = parseInt(String(getPref("lift")).trim(), 10);
      if (!Number.isFinite(lift)) {
        lift = DEFAULT_LIFT;
      }
      lift = Math.min(MAX_LIFT, Math.max(0, lift));
      document.documentElement.style.setProperty("--zbt-lift", lift + "px");
    } catch (e) {
      warn("не удалось применить настройки:", e);
    }
  }

  // ---------------------------------------------------------------------------
  // Подписки
  // ---------------------------------------------------------------------------
  function subscribe() {
    // Изменения закладок
    try {
      const observers = state.places.observers;
      state.placesListener = events => {
        for (const event of events) {
          if (event.type === "favicon-changed") {
            const target = normalizeUrl(event.url);
            if (state.tiles.some(t => normalizeUrl(t.url) === target)) {
              scheduleRefresh(500);
            }
          } else {
            scheduleRefresh();
          }
        }
      };
      state.placesEvents = [
        "bookmark-added",
        "bookmark-removed",
        "bookmark-moved",
        "bookmark-title-changed",
        "bookmark-url-changed",
      ];
      observers.addListener(state.placesEvents, state.placesListener);
      try {
        // Отдельно: в старых сборках такого события может не быть
        observers.addListener(["favicon-changed"], state.placesListener);
        state.faviconEvents = ["favicon-changed"];
      } catch (e) {}
    } catch (e) {
      warn("не удалось подписаться на изменения закладок:", e);
    }

    // Смена вкладки и адреса: подсветка текущей плитки
    try {
      gBrowser.tabContainer.addEventListener("TabSelect", updateHighlight);
      state.progressListener = {
        onLocationChange: () => updateHighlight(),
        QueryInterface: ChromeUtils.generateQI([
          "nsIWebProgressListener",
          "nsISupportsWeakReference",
        ]),
      };
      gBrowser.addProgressListener(state.progressListener);
    } catch (e) {
      warn("не удалось подписаться на смену вкладок:", e);
    }

    // Смена, переименование и создание пространств Zen
    try {
      state.spaceListener = () => scheduleRefresh(50);
      for (const type of SPACE_EVENTS) {
        window.addEventListener(type, state.spaceListener);
      }

      // События выше приходят не при каждом переключении, поэтому главный
      // сигнал другой: Zen записывает активное пространство в настройку.
      // Плюс сверяемся при каждой смене вкладки.
      state.spaceCheck = () => {
        try {
          const current = window.gZenWorkspaces?.activeWorkspace || "";
          if (current !== state.shownSpace) {
            scheduleRefresh(0);
          }
        } catch (e) {}
      };
      state.spacePrefObserver = { observe: () => state.spaceCheck() };
      Services.prefs.addObserver(ACTIVE_SPACE_PREF, state.spacePrefObserver);
      gBrowser.tabContainer.addEventListener("TabSelect", state.spaceCheck);
      // Настройка папки для Ctrl+D общая на все окна: при переходе в окно
      // возвращаем в неё папку пространства этого окна
      window.addEventListener("activate", syncDefaultLocation);
    } catch (e) {
      warn("не удалось подписаться на пространства:", e);
    }

    // Настройки
    try {
      state.prefObserver = {
        observe: (_subject, _topic, name) => {
          applyPrefs();
          syncDefaultLocation();
          if (/\.(folder|per-space)$/.test(String(name))) {
            scheduleRefresh();
          }
        },
      };
      Services.prefs.addObserver(PREF_BRANCH, state.prefObserver);
    } catch (e) {
      warn("не удалось подписаться на настройки:", e);
    }

    window.addEventListener("unload", unsubscribe, { once: true });
  }

  function unsubscribe() {
    clearTimeout(state.refreshTimer);
    try {
      if (state.placesListener) {
        state.places.observers.removeListener(
          state.placesEvents,
          state.placesListener
        );
        if (state.faviconEvents) {
          state.places.observers.removeListener(
            state.faviconEvents,
            state.placesListener
          );
        }
      }
    } catch (e) {}
    try {
      if (state.progressListener) {
        gBrowser.removeProgressListener(state.progressListener);
      }
      gBrowser.tabContainer.removeEventListener("TabSelect", updateHighlight);
    } catch (e) {}
    try {
      if (state.prefObserver) {
        Services.prefs.removeObserver(PREF_BRANCH, state.prefObserver);
      }
      if (state.spacePrefObserver) {
        Services.prefs.removeObserver(
          ACTIVE_SPACE_PREF,
          state.spacePrefObserver
        );
      }
    } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // Запуск
  // ---------------------------------------------------------------------------
  function init() {
    try {
      if (typeof gBrowser === "undefined" || !gBrowser?.tabContainer) {
        warn("gBrowser недоступен, мод не запущен");
        return;
      }
      const essentials = document.getElementById("zen-essentials");
      if (!essentials?.parentNode) {
        warn(
          "не найден #zen-essentials (другая версия Zen?), мод не запущен"
        );
        return;
      }
      if (window.gZenWorkspaces && !window.gZenWorkspaces.shouldHaveWorkspaces) {
        return; // всплывающее окно сайта без боковой панели
      }
      state.places = getPlaces();
      if (!state.places) {
        return;
      }
      if (document.getElementById(CONTAINER_ID)) {
        return;
      }

      const container = html("div");
      container.id = CONTAINER_ID;
      container.setAttribute("skipintoolbarset", "true");
      // Пока стили мода не загружены (или мод выключен в Sine), блок скрыт.
      // Показывает его правило из bookmark-tiles.css.
      container.style.display = "none";

      const grid = html("div", "zbt-grid");
      container.appendChild(grid);

      state.container = container;
      state.grid = grid;
      state.popup = buildPopup();

      attachGridEvents(container);
      attachDropEvents(container);
      applyPrefs();
      state.essentials = essentials;
      placeContainer();

      // Закреплённые вкладки и пространства появляются не сразу: ждём, пока Zen
      // их восстановит, иначе первый перенос окажется неполным
      whenSpacesReady().then(() => {
        if (window.closed) {
          return;
        }
        if (!isTemporaryWindow()) {
          api.createSpaceFolders = createSpaceFolders;
        }
        api.ready = true;
        subscribe();
        refresh();
      });
    } catch (e) {
      warn("ошибка запуска:", e);
    }
  }

  async function whenSpacesReady() {
    try {
      await window.SessionStore?.promiseAllWindowsRestored;
      await window.gZenWorkspaces?.promiseInitialized;
    } catch (e) {
      warn("пространства Zen не готовы:", e);
    }
  }

  function start() {
    try {
      if (window.gBrowserInit?.delayedStartupFinished) {
        init();
        return;
      }
      const topic = "browser-delayed-startup-finished";
      const observer = subject => {
        if (subject !== window) {
          return;
        }
        Services.obs.removeObserver(observer, topic);
        init();
      };
      Services.obs.addObserver(observer, topic);
    } catch (e) {
      warn("ошибка запуска:", e);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
