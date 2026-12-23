import QtQuick 2.15
/** Menü von unten: Auswahl oder eine Frage mit Textfeld */
Item {
    id: s
    property bool opened: false
    property string title
    property string note
    /** Funktionen überleben in `modelData` nur mit Qt 6, deshalb hier nachschlagen */
    property var items: []
    property var answer: null
    property string button
    anchors.fill: parent
    visible: opened || dim.opacity > 0

    function show(t, n, list) { title = t; note = n; items = list; answer = null; opened = true }
    function ask(t, label, value, b, done) { title = t; note = ""; items = []; field.label = label; field.text = value; button = b; answer = done; opened = true; field.input.forceActiveFocus() }
    function close() { opened = false; field.input.focus = false }
    function send() { var text = field.text.trim(); if (!text) return; var done = answer; close(); done(text) }

    Rectangle { id: dim; anchors.fill: parent; color: "#000"; opacity: s.opened ? 0.7 : 0; Behavior on opacity { NumberAnimation { duration: 180 } } }
    MouseArea { anchors.fill: parent; enabled: s.opened; onClicked: s.close(); onWheel: function (wheel) { wheel.accepted = true } }
    Rectangle {
        id: box
        width: Math.min(parent.width, 520); anchors.horizontalCenter: parent.horizontalCenter
        height: Math.min(parent.height * 0.8, body.contentHeight + 24); radius: 14; color: "#282828"
        y: s.opened ? (app.wide ? (parent.height - height) / 2 : parent.height - height + 14) : parent.height
        Behavior on y { NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }
        MouseArea { anchors.fill: parent }
        Flickable {
            id: body
            anchors { fill: parent; topMargin: 12 }
            contentHeight: inside.height; clip: true; boundsBehavior: Flickable.StopAtBounds
            Column {
                id: inside
                width: parent.width; topPadding: 8; bottomPadding: app.wide ? 8 : 26
                T { x: 20; width: parent.width - 40; text: s.title; font.pixelSize: 18; font.bold: true }
                T { x: 20; width: parent.width - 40; topPadding: 4; text: s.note; visible: text !== ""; color: app.muted; font.pixelSize: 14 }
                Item { width: 1; height: 10 }
                Repeater {
                    model: s.items
                    Item {
                        width: inside.width; height: 50
                        Accessible.role: Accessible.MenuItem; Accessible.name: modelData.text
                        Row {
                            id: line
                            x: 20; anchors.verticalCenter: parent.verticalCenter; spacing: 16
                            Icon { name: modelData.icon; size: 22; color: modelData.on ? app.accent : app.muted }
                            T { width: inside.width - 78; height: 22; text: modelData.text; font.pixelSize: 16; color: modelData.on ? app.accent : "#fff" }
                        }
                        Tap { anchors.fill: parent; press: line; onClicked: { var item = s.items[index]; if (!item.stay) s.close(); item.run() } }
                    }
                }
                Column {
                    visible: s.answer !== null; x: 20; width: parent.width - 40; spacing: 16; bottomPadding: 12
                    Field { id: field; width: parent.width; onAccepted: s.send() }
                    Pill { width: parent.width; solid: true; text: s.button; onClicked: s.send() }
                }
            }
        }
    }
}
