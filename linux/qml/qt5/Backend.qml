import QtQuick 2.15
import QtMultimedia 5.15

/**
 * Ton mit Qt 5, so läuft es auf Ubuntu Touch. Die ganze Liste geht an `Playlist`: Dort spielt der Mediendienst
 * des Systems weiter, auch wenn die App im Hintergrund schläft und selbst nichts mehr tun kann.
 */
Item {
    id: b
    property alias index: list.currentIndex
    readonly property real position: wanted || audio.position / 1000
    readonly property bool playing: audio.playbackState === Audio.PlayingState
    readonly property bool busy: playing && (audio.status === Audio.Loading || audio.status === Audio.Stalled)
    property string repeat: "off"
    property real wanted: 0
    signal failed(string message)

    Playlist { id: list; playbackMode: b.repeat === "one" ? Playlist.CurrentItemInLoop : b.repeat === "all" ? Playlist.Loop : Playlist.Sequential }
    Audio {
        id: audio
        playlist: list
        audioRole: Audio.MusicRole
        onError: b.failed(errorString)
        // Spulen geht erst, wenn der Song offen ist
        onSeekableChanged: b.catchUp()
        onStatusChanged: b.catchUp()
    }
    function catchUp() {
        if (!wanted || !audio.seekable) return
        var to = wanted
        wanted = 0
        audio.seek(to * 1000)
    }
    function load(urls, i, start, from) {
        audio.stop()
        list.clear()
        wanted = from
        if (!urls.length) return
        list.addItems(urls)
        list.currentIndex = i
        if (start) audio.play()
    }
    function play() { audio.play() }
    function pause() { audio.pause() }
    function seek(seconds) { if (audio.seekable) audio.seek(seconds * 1000); else wanted = seconds }
    function jump(i) { wanted = 0; list.currentIndex = i }
    function replaceAfter(i, urls) {
        if (list.itemCount > i + 1) list.removeItems(i + 1, list.itemCount - 1)
        if (urls.length) list.addItems(urls)
    }
}
