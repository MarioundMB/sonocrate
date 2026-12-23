import QtQuick 2.15
Rectangle {
    id: b
    property int size: 56
    property bool on: false
    property alias hovered: tap.containsMouse
    signal clicked()
    width: size; height: size; radius: size / 2; color: app.accent
    Accessible.role: Accessible.Button; Accessible.name: on ? tr("Pause") : tr("Abspielen"); Accessible.onPressAction: clicked()
    Icon { anchors.centerIn: parent; anchors.horizontalCenterOffset: b.on ? 0 : b.size / 28; name: b.on ? "pause" : "play"; full: true; color: app.ink; size: b.size * 0.44 }
    Tap { id: tap; anchors.fill: parent; hoverEnabled: true; onClicked: b.clicked() }
    scale: tap.pressed ? 0.94 : 1
    Behavior on scale { NumberAnimation { duration: 120 } }
}
