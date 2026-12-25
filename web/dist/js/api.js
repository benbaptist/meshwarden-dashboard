/* MW.api — the dashboard's only door to the bridge's REST + WebSocket API.

   Classic script (IIFE), no dependencies, sets window.MW.api.

   - Token lives in localStorage under "mw-token"; empty/unset means the
     bridge runs open and no Authorization header is sent.
   - request() resolves the parsed JSON body and rejects an Error carrying
     .code (the bridge's gRPC code name, e.g. "Unavailable"), .message and
     .status (the HTTP status, 0 for a transport failure).
   - Device commands answer HTTP 200 with {"ok":false,"error":"..."} when the
     node refuses the command; that is a successful request, so request()
     resolves it and the caller checks .ok.
   - connect() holds one WebSocket open, reconnecting with backoff. There is
     no polling: everything live arrives as a frame on that socket. */

(function () {
  window.MW = window.MW || {};

  var BASE = "/api/v1";
  var TOKEN_KEY = "mw-token";
  var BACKOFF_MS = [1000, 2000, 5000, 10000]; // last value is the cap

  /* ---------- token ---------- */

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || "";
    } catch (e) {
      return "";
    }
  }

  function setToken(t) {
    var v = t == null ? "" : String(t).trim();
    try {
      if (v) localStorage.setItem(TOKEN_KEY, v);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* storage unavailable (private mode); the token simply is not kept */
    }
  }

  /* ---------- errors ---------- */

  // Build the Error every failed request rejects with. The bridge's error
  // body is {"code":"Unavailable","message":"..."}; anything else (a proxy's
  // HTML page, an empty body) still has to surface as a usable Error.
  function apiError(status, statusText, body, rawText) {
    var code = "Error";
    var message = "";
    if (body && typeof body === "object") {
      if (typeof body.code === "string" && body.code) code = body.code;
      if (typeof body.message === "string" && body.message) message = body.message;
      else if (typeof body.error === "string" && body.error) message = body.error;
    }
    if (!message) {
      var text = (rawText || "").replace(/\s+/g, " ").trim();
      if (text) message = text.slice(0, 200);
      else if (statusText) message = status + " " + statusText;
      else message = "HTTP " + status;
    }
    var err = new Error(message);
    err.code = code;
    err.status = status;
    return err;
  }

  function networkError(cause) {
    var detail = cause && cause.message ? cause.message : "request failed";
    var err = new Error("Cannot reach the bridge (" + detail + ")");
    err.code = "Network";
    err.status = 0;
    err.cause = cause;
    return err;
  }

  /* ---------- request ---------- */

  function parseJSON(text) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      return undefined; // not JSON
    }
  }

  function request(method, path, body) {
    var url = BASE + (path.charAt(0) === "/" ? path : "/" + path);
    var headers = { Accept: "application/json" };
    var token = getToken();
    if (token) headers.Authorization = "Bearer " + token;

    var init = { method: method, headers: headers, credentials: "same-origin" };
    if (body !== undefined && body !== null && method !== "GET" && method !== "HEAD") {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    return fetch(url, init).then(function (res) {
      return res.text().then(function (text) {
        var data = parseJSON(text);
        if (!res.ok) throw apiError(res.status, res.statusText, data, text);
        if (data === undefined) return text; // 2xx with a non-JSON body
        return data;
      });
    }, function (cause) {
      throw networkError(cause);
    });
  }

  /* ---------- query strings ---------- */

  // The bridge binds query parameters by proto json name (camelCase) and
  // rejects unknown ones, so only defined, non-empty values are sent.
  var PARAM_ALIAS = {
    channel_idx: "channelIdx",
    channel_id: "channelId",
    after_ts: "afterTs",
    before_ts: "beforeTs",
    device_only: "deviceOnly",
    hash_size: "hashSize",
    tx_power: "txPower",
    epoch_secs: "epochSecs",
    public_key: "publicKey",
  };

  function query(params) {
    if (!params) return "";
    var parts = [];
    Object.keys(params).forEach(function (key) {
      var value = params[key];
      if (value === undefined || value === null || value === "") return;
      var name = PARAM_ALIAS[key] || key;
      parts.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(value)));
    });
    return parts.length ? "?" + parts.join("&") : "";
  }

  function seg(value) {
    return encodeURIComponent(String(value));
  }

  /* ---------- REST surface ---------- */

  var api = {
    getToken: getToken,
    setToken: setToken,
    request: request,

    // daemon & device
    health: function () { return request("GET", "/health"); },
    status: function () { return request("GET", "/status"); },
    deviceInfo: function () { return request("GET", "/device/info"); },
    deviceSelf: function () { return request("GET", "/device/self"); },
    battery: function () { return request("GET", "/device/battery"); },
    deviceStats: function () { return request("GET", "/device/stats"); },

    // contacts
    contacts: function (params) { return request("GET", "/contacts" + query(params)); },
    syncContacts: function () { return request("POST", "/contacts/sync"); },
    removeContact: function (publicKey) {
      return request("DELETE", "/contacts/" + seg(publicKey));
    },
    ping: function (publicKey, hashSize) {
      var body = hashSize === undefined || hashSize === null ? {} : { hashSize: hashSize };
      return request("POST", "/contacts/" + seg(publicKey) + "/ping", body);
    },

    // favorites (server-side, so they follow the account across browsers)
    favorites: function () { return request("GET", "/favorites"); },
    setFavorite: function (publicKey, favorite) {
      return request("PUT", "/favorites/" + seg(publicKey), { favorite: !!favorite });
    },

    // remote administration of repeaters and room servers
    sendRepeaterCommand: function (publicKey, command) {
      return request("POST", "/contacts/" + seg(publicKey) + "/command", { command: command });
    },
    roomLogin: function (publicKey, password) {
      return request("POST", "/contacts/" + seg(publicKey) + "/room/login", { password: password });
    },
    roomLogout: function (publicKey) {
      return request("POST", "/contacts/" + seg(publicKey) + "/room/logout");
    },

    // messaging
    messages: function (params) { return request("GET", "/messages" + query(params)); },
    sendMessage: function (destination, text) {
      return request("POST", "/messages", { destination: destination, text: text });
    },
    sendChannelMessage: function (channelIdx, text) {
      return request("POST", "/channels/" + seg(channelIdx) + "/messages", { text: text });
    },
    channels: function () { return request("GET", "/channels"); },

    // device configuration & commands
    advert: function (flood) {
      return request("POST", "/device/advert", { flood: !!flood });
    },
    setName: function (name) { return request("PUT", "/device/name", { name: name }); },
    setRadio: function (r) { return request("PUT", "/device/radio", r || {}); },
    setTxPower: function (n) { return request("PUT", "/device/tx-power", { txPower: n }); },
    setCoords: function (lat, lon) { return request("PUT", "/device/coords", { lat: lat, lon: lon }); },
    setTime: function (secs) { return request("PUT", "/device/time", { epochSecs: secs }); },
    reboot: function () { return request("POST", "/device/reboot"); },
  };

  /* ---------- live events ---------- */

  function wsUrl() {
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    var url = proto + "//" + location.host + BASE + "/ws";
    var token = getToken();
    if (token) url += "?access_token=" + encodeURIComponent(token);
    return url;
  }

  // connect(handlers) -> {close()}. handlers: {onStatus(s), onEvent(e), onOpen(), onClose()}.
  // The socket reconnects on its own: 1s, 2s, 5s, then 10s forever. Events
  // missed while it was down are not replayed by the bridge, so onOpen is the
  // caller's cue to refetch state.
  function connect(handlers) {
    handlers = handlers || {};
    var attempt = 0;
    var stopped = false;
    var ws = null;
    var timer = null;

    function emit(name, arg) {
      var fn = handlers[name];
      if (typeof fn !== "function") return;
      try {
        fn(arg);
      } catch (e) {
        /* a broken handler must not kill the reconnect loop */
      }
    }

    function schedule() {
      if (stopped) return;
      var delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
      attempt += 1;
      timer = setTimeout(open, delay);
    }

    function open() {
      timer = null;
      if (stopped) return;
      var sock;
      try {
        sock = new WebSocket(wsUrl());
      } catch (e) {
        schedule();
        return;
      }
      ws = sock;

      sock.onopen = function () {
        if (ws !== sock) return;
        attempt = 0; // connected: the next failure starts the ladder over
        emit("onOpen");
      };

      sock.onmessage = function (ev) {
        if (ws !== sock) return;
        var frame;
        try {
          frame = JSON.parse(ev.data);
        } catch (e) {
          return;
        }
        if (!frame || typeof frame !== "object") return;
        if (frame.type === "status") {
          emit("onStatus", frame.status || { daemon: false, device: false });
        } else if (frame.type === "event" && frame.event) {
          emit("onEvent", frame.event);
        }
        // "error" frames carry a server-side notice; there is no handler for them.
      };

      sock.onclose = function () {
        if (ws !== sock) return;
        ws = null;
        emit("onClose");
        schedule();
      };

      sock.onerror = function () {
        /* browsers follow this with onclose, which owns the reconnect */
      };
    }

    open();

    return {
      close: function () {
        stopped = true;
        if (timer) clearTimeout(timer);
        timer = null;
        if (ws) {
          try {
            ws.close();
          } catch (e) {
            /* already closed */
          }
        }
      },
    };
  }

  api.connect = connect;

  MW.api = api;
})();
