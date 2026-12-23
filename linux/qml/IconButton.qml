import QtQuick 2.15
Item {
    id: b
    property alias name: icon.name
    property alias color: icon.color
    property alias full: icon.full
    property alias size: icon.size
    property string label
    signal clicked()
    width: 44; height: 44
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.onPressAction: clicked()
    Icon { id: icon; anchors.centerIn: parent }
    Tap { anchors.fill: parent; press: icon; onClicked: b.clicked() }
}
