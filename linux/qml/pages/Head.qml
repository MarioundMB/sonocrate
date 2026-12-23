import QtQuick 2.15
import ".."
/** Kopfzeile mit Zurück-Pfeil */
Item {
    property alias title: name.text
    width: parent ? parent.width : 0; height: 60
    IconButton { id: arrow; x: 6; anchors.verticalCenter: parent.verticalCenter; visible: app.stack.length > 1; name: "chevron-left"; size: 28; label: tr("Zurück"); onClicked: app.back() }
    T { id: name; anchors { left: arrow.visible ? arrow.right : parent.left; leftMargin: arrow.visible ? 4 : app.pad; right: parent.right; rightMargin: 60; verticalCenter: parent.verticalCenter } font.pixelSize: arrow.visible ? 18 : 25; font.bold: true }
}
