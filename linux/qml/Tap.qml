import QtQuick 2.15
/** Fläche zum Antippen, federt leicht ein */
MouseArea {
    id: area
    property Item press: parent
    cursorShape: Qt.PointingHandCursor
    Binding { target: area.press; property: "opacity"; value: area.pressed ? 0.6 : 1; when: area.press !== null }
}
