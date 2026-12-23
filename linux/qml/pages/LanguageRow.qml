import QtQuick 2.15
import ".."
import "../i18n.js" as Words
Item {
    id: r
    property var names: Words.languages
    height: 48
    Row {
        id: line
        anchors.centerIn: parent; spacing: 10
        Icon { name: "globe"; size: 20; color: app.muted }
        T { height: 20; text: r.names[client.language]; font.bold: true }
        Icon { name: "chevron-down"; size: 18; color: app.muted }
    }
    Accessible.role: Accessible.Button; Accessible.name: tr("Sprache")
    Tap {
        anchors.fill: parent; press: line
        onClicked: app.showSheet(tr("Sprache"), "", Object.keys(r.names).map(function (l) { return { icon: l === client.language ? "check" : "globe", on: l === client.language, text: r.names[l], run: function () { client.language = l } } }))
    }
}
