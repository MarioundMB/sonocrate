import QtQuick
import QtMultimedia

/** Ton mit Qt 6. Eine Playlist gibt es dort nicht mehr, deshalb führt die App die Liste selbst. */
Item {
    id: b
    property int index: -1
    readonly property real position: wanted || (fresh ? 0 : audio.position / 1000)
    /** Neuer Song, die Stelle vom vorigen gilt nicht mehr */
    property bool fresh: true
    property bool on: false
    readonly property bool playing: on
    readonly property bool busy: on && (audio.mediaStatus === MediaPlayer.LoadingMedia || audio.mediaStatus === MediaPlayer.StalledMedia)
    property string repeat: "off"
    property real wanted: 0
    property var urls: []
    signal failed(string message)

    MediaPlayer {
        id: audio
        audioOutput: AudioOutput {}
        onErrorOccurred: function (error, text) { b.on = false; b.failed(text) }
        onSeekableChanged: b.catchUp()
        onPositionChanged: if (playbackState === MediaPlayer.PlayingState) b.fresh = false
        onMediaStatusChanged: {
            b.catchUp()
            if (mediaStatus !== MediaPlayer.EndOfMedia || !b.on) return
            // Erst hier fertig werden lassen, sonst wechselt die Quelle mitten im Ereignis
            Qt.callLater(b.ended)
        }
    }
    function ended() {
        if (repeat === "one") { audio.position = 0; audio.play(); return }
        if (index + 1 < urls.length) return jump(index + 1)
        if (repeat === "all") return jump(0)
        on = false
        index = -1
    }
    function catchUp() {
        if (!wanted || !audio.seekable) return
        var to = wanted
        wanted = 0
        fresh = false
        audio.position = to * 1000
    }
    function open(i) { audio.stop(); fresh = true; audio.source = urls[i]; if (on) audio.play() }
    function load(list, i, start, from) {
        on = start
        urls = list
        wanted = from
        index = i
        if (i < 0) { audio.stop(); audio.source = "" } else open(i)
    }
    function play() { on = true; audio.play() }
    function pause() { on = false; audio.pause() }
    function seek(seconds) { wanted = seconds; catchUp() }
    function jump(i) {
        wanted = 0
        var same = i === index
        index = i
        open(i)
        if (same) indexChanged()
    }
    function replaceAfter(i, more) { urls = urls.slice(0, i + 1).concat(more) }
}
