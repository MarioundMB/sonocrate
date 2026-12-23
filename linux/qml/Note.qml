import QtQuick 2.15
/** Laden, Fehler und leere Seiten */
Column {
    id: n
    property bool loading: false
    property string error
    property string title
    property string text
    signal retry()
    visible: loading || error !== "" || title !== ""
    spacing: 14
    Item {
        width: parent.width; height: 48; visible: n.loading && !n.error
        Icon { id: disc; anchors.centerIn: parent; name: "disc-3"; color: app.muted; size: 36
            RotationAnimation on rotation { from: 0; to: 360; duration: 1600; loops: Animation.Infinite; running: disc.visible } }
    }
    T { width: parent.width; visible: !n.loading && text !== ""; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; font.pixelSize: 19; font.bold: true; text: n.error ? tr("Das hat nicht geklappt") : n.title }
    T { width: parent.width; visible: !n.loading && text !== ""; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; color: app.muted; text: n.error || n.text }
    Pill { anchors.horizontalCenter: parent.horizontalCenter; visible: n.error !== ""; text: tr("Erneut versuchen"); onClicked: n.retry() }
}
