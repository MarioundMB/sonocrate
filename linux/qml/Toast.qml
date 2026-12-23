import QtQuick 2.15
Rectangle {
    id: t
    function show(message) { label.text = message; gone.restart(); opacity = 1 }
    anchors { horizontalCenter: parent.horizontalCenter; bottom: parent.bottom; bottomMargin: 140 }
    width: Math.min(parent.width - 32, label.implicitWidth + 40); height: label.height + 24; radius: 8; color: "#fff"
    opacity: 0; visible: opacity > 0
    Behavior on opacity { NumberAnimation { duration: 180 } }
    Timer { id: gone; interval: 3500; onTriggered: t.opacity = 0 }
    T { id: label; anchors.centerIn: parent; width: Math.min(implicitWidth, t.parent.width - 72); color: "#000"; wrapMode: Text.Wrap; horizontalAlignment: Text.AlignHCenter }
}
