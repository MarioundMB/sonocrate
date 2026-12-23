import QtQuick 2.15
Item {
    id: s
    property real value: 0
    property real to: 1
    property bool drag: area.pressed
    property real wanted: 0
    readonly property real shown: drag ? wanted : value
    signal moved(real value)
    height: 32
    Rectangle { id: track; width: parent.width; height: 4; radius: 2; color: "#4d4d4d"; anchors.verticalCenter: parent.verticalCenter }
    Rectangle { id: fill; width: s.to > 0 ? track.width * Math.max(0, Math.min(1, s.shown / s.to)) : 0; height: 4; radius: 2; color: s.drag || area.containsMouse ? app.accent : "#fff"; anchors.verticalCenter: parent.verticalCenter }
    Rectangle { width: 14; height: 14; radius: 7; color: "#fff"; anchors.verticalCenter: parent.verticalCenter; x: fill.width - 7 }
    MouseArea {
        id: area
        anchors.fill: parent; hoverEnabled: true; preventStealing: true
        function at(x) { return Math.max(0, Math.min(1, x / width)) * s.to }
        onPressed: function (mouse) { s.wanted = at(mouse.x) }
        onPositionChanged: function (mouse) { if (pressed) s.wanted = at(mouse.x) }
        onReleased: s.moved(s.wanted)
    }
}
