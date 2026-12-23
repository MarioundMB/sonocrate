import QtQuick 2.15
import QtQuick.LocalStorage 2.15
import "i18n.js" as Words

/** Verbindung zum Server, Anmeldung und alles, was sich die App merkt. */
QtObject {
    id: client

    property string url: ""
    property string token: ""
    /** Öffnet nur Cover und Songs, deshalb darf es in Adressen stehen */
    property string mediaToken: ""
    property var me: null
    property string language: "de"
    /** kbit/s, 0 ist das Original */
    property int quality: 0
    readonly property bool ready: url !== "" && token !== ""

    signal failed(string message)

    property var db: null
    function read(key, otherwise) {
        try {
            var value = otherwise
            db.readTransaction(function (tx) {
                var r = tx.executeSql("SELECT value FROM kv WHERE key = ?", [key])
                if (r.rows.length) value = JSON.parse(r.rows.item(0).value)
            })
            return value
        } catch (e) { return otherwise }
    }
    function write(key, value) {
        try {
            db.transaction(function (tx) { tx.executeSql("INSERT OR REPLACE INTO kv VALUES (?, ?)", [key, JSON.stringify(value)]) })
        } catch (e) { console.warn("Speichern ging nicht:", e) }
    }

    function start() {
        try {
            db = LocalStorage.openDatabaseSync("sonocrate", "1", "Sonocrate", 1000000)
            db.transaction(function (tx) { tx.executeSql("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT)") })
        } catch (e) { console.warn("Kein Speicher:", e) }
        var system = Qt.locale().name.slice(0, 2)
        language = read("language", Words.known(system) ? system : "en")
        quality = read("quality", 0)
        var s = read("server", null)
        // `token` zuletzt, denn damit geht die App los
        if (s) { url = s.url; mediaToken = s.mediaToken || ""; token = s.token || "" }
        if (ready) get("/api/me", function (r) { me = r }, function () {})
    }
    onLanguageChanged: if (db) write("language", language)
    onQualityChanged: if (db) write("quality", quality)

    function tr(text) {
        return Words.translate(language, text, Array.prototype.slice.call(arguments, 1))
    }

    // --- Anfragen ---------------------------------------------------------

    property Component clock: Component { Timer { running: true } }
    function later(ms, run) {
        var t = clock.createObject(client, { interval: ms })
        t.triggered.connect(function () { t.destroy(); run() })
        return t
    }

    /** `done(daten)` oder `fail(meldung, status)`. Status 0 heißt: Server nicht erreicht. */
    function send(method, address, body, done, fail, timeout) {
        var xhr = new XMLHttpRequest()
        var over = false
        var own = url !== "" && address.indexOf(url + "/") === 0
        var guard = later(timeout || 20000, function () { if (over) return; over = true; xhr.abort(); fail(tr("Keine Verbindung zum Server"), 0) })
        var end = function (run) { if (over) return; over = true; guard.stop(); guard.destroy(); run() }
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== XMLHttpRequest.DONE) return
            end(function () {
                var data = null
                try { data = JSON.parse(xhr.responseText) } catch (e) { /* kein JSON */ }
                if (xhr.status >= 200 && xhr.status < 300 && data) return done(data)
                if (xhr.status === 401 && own && token !== "") forget()
                fail(xhr.status ? tr(data && data.error ? data.error : "Fehler {0}", xhr.status) : tr("Keine Verbindung zum Server"), xhr.status)
            })
        }
        xhr.open(method, address)
        xhr.setRequestHeader("X-Sonocrate-App", "1")
        // Das Token geht nur an den Server, bei dem man angemeldet ist.
        if (own && token !== "") xhr.setRequestHeader("Authorization", "Bearer " + token)
        if (body) { xhr.setRequestHeader("Content-Type", "application/json"); xhr.send(JSON.stringify(body)) }
        else xhr.send()
    }
    function get(path, done, fail) { send("GET", url + path, null, done, fail || client.failed) }
    function post(path, body, done, fail) { send("POST", url + path, body, done || function () {}, fail || client.failed) }

    function query(params) {
        var out = []
        for (var k in params) if (params[k] !== undefined) out.push(k + "=" + encodeURIComponent(params[k]))
        return out.join("&")
    }
    function rest(method, params, done, fail) { get("/api/rest/" + method + "?" + query(params || {}), done, fail) }
    function change(method, params, done, fail) { post("/api/rest/" + method, params, done, fail) }

    function media(path) { return url + path + "&auth=" + encodeURIComponent(mediaToken) }
    function cover(id, size) { return id && ready ? media("/api/rest/getCoverArt?" + query({ id: id, size: size > 320 ? 640 : size > 96 ? 320 : 96 })) : "" }
    function stream(id, offset) {
        return media("/api/rest/stream?" + query(quality ? { id: id, format: "mp3", maxBitRate: quality, timeOffset: offset ? Math.floor(offset) : undefined } : { id: id, format: "raw" }))
    }

    // --- Server finden und anmelden ---------------------------------------

    function isHome(host) {
        return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) || /\.(local|lan|home|internal|box)$/.test(host) || host.indexOf(".") < 0
    }
    /** Ohne http:// davor gilt zuerst HTTPS. Unverschlüsselt probiert die App von sich aus nur im Heimnetz. */
    function find(input, done, fail) {
        var text = input.trim().replace(/\/+$/, "")
        if (!text) return fail(tr("Gib die Adresse deines Servers ein"))
        var tries = []
        if (/^https?:\/\//i.test(text)) tries.push(text)
        else {
            tries.push("https://" + text)
            var host = text.split(/[:\/]/)[0]
            if (isHome(host.toLowerCase())) {
                tries.push("http://" + text)
                if (text === host) tries.push("http://" + text + ":4600")
            }
        }
        var next = function () {
            var base = tries.shift()
            if (!base) return fail(tr("Dort antwortet kein Sonocrate-Server. Stimmt die Adresse?"))
            base = base.replace(/^(https?:\/\/[^\/]+).*$/i, "$1")
            send("GET", base + "/api/info", null, function (info) { if (info.app === "sonocrate") done(base, info); else next() }, next, 6000)
        }
        next()
    }
    function login(base, username, password, done, fail) {
        send("POST", base + "/api/login", { username: username, password: password }, function (r) {
            write("server", { url: base, token: r.token, mediaToken: r.mediaToken })
            url = base; me = r; mediaToken = r.mediaToken; token = r.token
            done()
        }, fail)
    }
    /** Abmelden. Die Adresse bleibt für das nächste Mal stehen. */
    function forget() {
        token = ""; mediaToken = ""; me = null
        write("server", { url: url })
    }
}
