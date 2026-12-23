import QtQuick 2.15
Rectangle {
    id: c
    property string art
    property bool round: false
    property bool liked: false
    property string glyph: "music"
    /** Farbe dahinter, damit runde Bilder ohne Maske auskommen */
    property color behind: app.panel
    color: liked ? "#b5651d" : "#333"
    gradient: liked ? warm : null
    Gradient { id: warm; GradientStop { position: 0; color: "#8a4a14" } GradientStop { position: 1; color: "#ffb224" } }
    Icon { anchors.centerIn: parent; name: c.liked ? "heart" : c.glyph; full: c.liked; color: c.liked ? "#fff" : "#7c7c7c"; size: Math.max(16, c.width * 0.42); visible: c.liked || image.status !== Image.Ready }
    Image {
        id: image
        anchors.fill: parent; asynchronous: true; fillMode: Image.PreserveAspectCrop
        source: c.liked || !c.art ? "" : client.cover(c.art, c.width * app.pixels)
        opacity: status === Image.Ready ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: 200 } }
    }
    Icon { anchors.fill: parent; size: c.width; visible: c.round; name: "ring"; color: c.behind }
}
