import QtQuick 2.15
Rectangle {
    id: b
    property string text
    property bool solid: false
    property bool busy: false
    signal clicked()
    implicitWidth: label.implicitWidth + 48; implicitHeight: 46; radius: height / 2
    color: solid ? app.accent : "transparent"
    border.color: solid ? "transparent" : "#7c7c7c"
    Accessible.role: Accessible.Button
    Accessible.name: text
    Accessible.onPressAction: clicked()
    T { id: label; anchors.centerIn: parent; width: Math.min(implicitWidth, b.width - 24); text: b.busy ? tr("Moment…") : b.text; font.bold: true; color: b.solid ? app.ink : "#fff" }
    Tap { anchors.fill: parent; enabled: !b.busy; onClicked: b.clicked() }
}
