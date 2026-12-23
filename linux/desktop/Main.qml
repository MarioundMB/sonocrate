import QtQuick
import QtQuick.Window
import "qml"

/** Hülle für Linux-Handys und PCs, mit Qt 6 */
Window {
    id: view
    visible: true
    title: app.player.song ? app.player.song.title + " · " + app.player.song.artist : "Sonocrate"
    color: "#000"
    width: 1180; height: 780; minimumWidth: 340; minimumHeight: 480

    App {
        id: app
        width: view.width
        height: view.height - (Qt.inputMethod.visible ? Math.max(0, view.height - Qt.inputMethod.keyboardRectangle.y) : 0)
        qt6: true; version: Qt.application.version; pixels: Screen.devicePixelRatio
    }
    Binding { target: mpris; property: "time"; value: app.player.time }
    Binding { target: mpris; property: "playing"; value: app.player.playing }
    Binding { target: mpris; property: "song"; value: app.player.song || {} }
    Connections {
        target: mpris
        function onPlay() { if (!app.player.playing) app.player.toggle() }
        function onPause() { if (app.player.playing) app.player.toggle() }
        function onToggle() { app.player.toggle() }
        function onNext() { app.player.next() }
        function onPrevious() { app.player.previous() }
        function onSeek(to) { app.player.seek(to) }
        function onRaise() { view.raise(); view.requestActivate() }
    }
}
