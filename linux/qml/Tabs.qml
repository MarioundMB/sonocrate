import QtQuick 2.15
Rectangle {
    color: "#000"
    Row {
        anchors.fill: parent
        Repeater {
            model: [{ to: "Home", icon: "house", text: tr("Start") }, { to: "Search", icon: "search", text: tr("Suche") }, { to: "Library", icon: "library", text: tr("Bibliothek") }]
            Item {
                width: parent.width / 3; height: parent.height
                Accessible.role: Accessible.PageTab; Accessible.name: modelData.text; Accessible.onPressAction: app.go(modelData.to)
                property bool on: app.tab === modelData.to
                Column {
                    id: inside
                    anchors.centerIn: parent; spacing: 4
                    Icon { anchors.horizontalCenter: parent.horizontalCenter; name: modelData.icon; color: on ? "#fff" : app.muted; size: 23 }
                    T { anchors.horizontalCenter: parent.horizontalCenter; text: modelData.text; font.pixelSize: 11; color: on ? "#fff" : app.muted }
                }
                Tap { anchors.fill: parent; press: inside; onClicked: app.go(modelData.to) }
            }
        }
    }
}
