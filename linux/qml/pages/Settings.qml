import QtQuick 2.15
import ".."
import "../i18n.js" as Words
Item {
    id: p
    property var args
    readonly property var qualities: ({ 0: tr("Original"), 320: "320 kbit/s", 192: "192 kbit/s", 96: "96 kbit/s" })
    Head { id: head; title: tr("Einstellungen") }
    Flickable {
        anchors { top: head.bottom; left: parent.left; right: parent.right; bottom: parent.bottom }
        contentHeight: all.height + 24; clip: true
        Column {
            id: all
            x: app.pad; width: Math.min(parent.width - 2 * app.pad, 640); spacing: 4
            Repeater {
                id: rows
                // Wie im Menü: `modelData` verliert mit Qt 5 die Funktionen
                property var list: [
                    { icon: "user", text: client.me ? client.me.name || client.me.username : "", note: client.url.replace(/^https?:\/\//, "") },
                    { icon: "globe", text: tr("Sprache"), note: Words.languages[client.language], run: function () {
                        app.showSheet(tr("Sprache"), "", Object.keys(Words.languages).map(function (l) { return { icon: l === client.language ? "check" : "globe", on: l === client.language, text: Words.languages[l], run: function () { client.language = l } } })) } },
                    { icon: "audio-lines", text: tr("Tonqualität"), note: p.qualities[client.quality], run: function () {
                        app.showSheet(tr("Tonqualität"), "", [0, 320, 192, 96].map(function (q) { return { icon: q === client.quality ? "check" : "audio-lines", on: q === client.quality, text: p.qualities[q], run: function () { app.player.changeQuality(q) } } })) } },
                    { icon: "info", text: tr("Über Sonocrate"), note: tr("Version {0}", app.version) + " · AGPL-3.0", run: function () {
                        app.showSheet("Sonocrate", tr("Version {0}", app.version), [{ icon: "code", text: tr("Quellcode"), run: function () { Qt.openUrlExternally("https://github.com/MarioundMB/sonocrate") } }]) } }
                ]
                model: list
                Item {
                    width: all.width; height: 68
                    Accessible.role: Accessible.Button; Accessible.name: modelData.text
                    Item {
                        id: line
                        anchors.fill: parent
                        Icon { id: sign; name: modelData.icon; anchors.verticalCenter: parent.verticalCenter }
                        Column {
                            anchors { left: sign.right; leftMargin: 18; right: parent.right; verticalCenter: parent.verticalCenter } spacing: 3
                            T { width: parent.width; text: modelData.text; font.bold: true; font.pixelSize: 16 }
                            T { width: parent.width; text: modelData.note; font.pixelSize: 14; color: app.muted }
                        }
                    }
                    Tap { anchors.fill: parent; press: line; enabled: !!rows.list[index].run; onClicked: rows.list[index].run() }
                }
            }
            Item { width: 1; height: 16 }
            Pill { text: tr("Abmelden"); onClicked: client.forget() }
        }
    }
}
