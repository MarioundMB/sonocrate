import QtQuick 2.15

/** Warteschlange und Steuerung. Den Ton macht `qt5/Backend.qml` oder `qt6/Backend.qml`, beide mit denselben Funktionen. */
Item {
    id: player

    property bool qt6: false
    /** Songs, dazu je ein Schlüssel, weil ein Song mehrmals vorkommen kann */
    property var queue: []
    property int index: -1
    readonly property var song: index >= 0 && index < queue.length ? queue[index].song : null
    readonly property var out: backend.item
    readonly property bool playing: !!out && out.playing
    readonly property bool busy: !!out && out.busy
    /** Umgewandelte Songs lädt der Server ab einer Stelle neu, dann beginnt der Player wieder bei 0. */
    property real offset: 0
    readonly property real time: out ? offset + out.position : 0
    readonly property real duration: song ? song.duration : 0
    property bool shuffle: false
    /** "off", "all" oder "one" */
    property string repeat: "off"
    property var original: []
    property int counter: 0
    property bool counted: false
    property bool changing: false

    signal failed(string message)

    Loader { id: backend; source: player.qt6 ? "qt6/Backend.qml" : "qt5/Backend.qml" }
    Connections {
        target: backend.item
        function onIndexChanged() {
            if (player.changing) return
            // Am Ende der Liste vorn stehen bleiben. Erst danach, mitten im Ereignis würde Qt 5 gleich weiterspielen.
            if (player.out.index < 0) { client.later(1, function () { if (player.out.index < 0 && player.queue.length) { player.show(0, false); player.save() } }); return }
            player.offset = 0
            player.index = player.out.index
            player.begun()
        }
        function onFailed(message) { player.failed(message) }
    }

    function wrap(songs) { return songs.map(function (s) { return { song: s, key: ++counter } }) }
    function addresses(items) { return items.map(function (q) { return client.stream(q.song.id) }) }
    function begun() {
        counted = false
        save()
        if (song && playing) client.change("scrobble", { id: song.id, submission: "false" }, null, function () {})
    }
    function shuffled(list) {
        var a = list.slice()
        for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t }
        return a
    }

    /** Lädt die ganze Liste neu und beginnt bei `i`. */
    function show(i, start, from) {
        var urls = addresses(queue)
        var skip = from || 0
        changing = true
        offset = 0
        if (skip && client.quality) { urls[i] = client.stream(queue[i].song.id, skip); offset = Math.floor(skip); skip = 0 }
        out.load(urls, i, start, skip)
        changing = false
        index = i
    }
    function play(songs, start, mix) {
        if (!songs.length) return
        var items = wrap(songs)
        original = items
        if (mix !== undefined) shuffle = mix
        var at = start === undefined ? (shuffle ? Math.floor(Math.random() * items.length) : 0) : start
        if (shuffle) {
            var first = items[at]
            queue = [first].concat(shuffled(items.filter(function (q) { return q !== first })))
            at = 0
        } else queue = items
        show(at, true)
        begun()
    }
    function toggle() {
        if (!song) return
        if (playing) { out.pause(); save() } else out.play()
    }
    function next() {
        if (index + 1 < queue.length) out.jump(index + 1)
        else if (repeat !== "off") out.jump(0)
    }
    function previous() {
        if (time > 3 || index <= 0) seek(0); else out.jump(index - 1)
    }
    function jump(i) { out.jump(i); out.play() }
    function seek(seconds) {
        if (!song) return
        if (client.quality) show(index, playing, seconds); else out.seek(seconds)
        save()
    }

    /** Lädt an derselben Stelle neu, denn vom alten Stream ist die Länge der Sprünge abhängig. */
    function changeQuality(q) {
        if (q === client.quality) return
        var at = time
        client.quality = q
        if (song) show(index, playing, at)
    }

    function rest(items) {
        out.replaceAfter(index, addresses(items))
        queue = queue.slice(0, index + 1).concat(items)
        save()
    }
    function playNext(songs) {
        if (!song) return play(songs, 0)
        var items = wrap(songs)
        original = original.concat(items)
        rest(items.concat(queue.slice(index + 1)))
    }
    function append(songs) {
        if (!song) return play(songs, 0)
        var items = wrap(songs)
        original = original.concat(items)
        rest(queue.slice(index + 1).concat(items))
    }
    function removeAt(i) {
        if (i <= index) return
        var gone = queue[i]
        original = original.filter(function (q) { return q !== gone })
        rest(queue.slice(index + 1).filter(function (q) { return q !== gone }))
    }
    function setShuffle(on) {
        shuffle = on
        if (!song) return
        var coming = queue.slice(index + 1)
        rest(on ? shuffled(coming) : original.filter(function (q) { return coming.indexOf(q) >= 0 }))
    }
    function cycleRepeat() { repeat = repeat === "off" ? "all" : repeat === "all" ? "one" : "off"; save() }
    onRepeatChanged: if (out) out.repeat = repeat

    function clear() {
        changing = true
        if (out) out.load([], -1, false, 0)
        changing = false
        queue = []; original = []; index = -1; offset = 0
        save()
    }

    // --- Merken ------------------------------------------------------------

    function save() {
        if (queue.length > 1000) return
        client.write("player", { songs: queue.map(function (q) { return q.song }), index: index, time: time, shuffle: shuffle, repeat: repeat })
    }
    function restore() {
        var s = client.read("player", null)
        if (!s || !s.songs || !s.songs.length || s.index < 0) return
        shuffle = !!s.shuffle; repeat = s.repeat || "off"
        queue = wrap(s.songs); original = queue
        show(Math.min(s.index, queue.length - 1), false, s.time)
    }

    onTimeChanged: {
        if (counted || !song || !playing || song.duration <= 30 || time < Math.min(song.duration / 2, 240)) return
        counted = true
        client.change("scrobble", { id: song.id, submission: "true" }, null, function () {})
    }
    Timer { interval: 10000; repeat: true; running: player.playing; onTriggered: player.save() }
}
