import QtQuick 2.15
import ".."
/** Erst der Server, dann das Konto */
Flickable {
    id: p
    property string base
    property var info: null
    property string error
    property bool busy: false
    contentHeight: Math.max(height, box.height); clip: true

    function find() {
        busy = true; error = ""
        client.find(address.text, function (url, i) { busy = false; base = url; info = i; if (!i.setup) name.input.forceActiveFocus() }, function (message) { busy = false; error = message })
    }
    function login(user, word) {
        busy = true; error = ""
        client.login(base, user, word, function () { busy = false }, function (message) { busy = false; error = message })
    }
    Column {
        id: box
        width: Math.min(parent.width - 48, 360); x: (p.width - width) / 2; y: Math.max(0, (p.contentHeight - height) / 2)
        spacing: 18; topPadding: 24; bottomPadding: 24
        Icon { anchors.horizontalCenter: parent.horizontalCenter; name: "logo"; color: app.accent; size: 64 }
        T { width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; font.pixelSize: 26; font.bold: true; text: p.base ? tr("Bei Sonocrate anmelden") : tr("Mit deinem Server verbinden") }
        T { width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; color: app.muted; text: p.base ? tr("Mit deinem Konto auf {0}", p.base.replace(/^https?:\/\//, "")) : tr("Sonocrate spielt die Musik von deinem eigenen Server.") }

        Column {
            visible: !p.base; width: parent.width; spacing: 18
            Field { id: address; width: parent.width; label: tr("Adresse"); text: client.url; input.inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase; onAccepted: p.find() }
            Pill { width: parent.width; solid: true; busy: p.busy; text: tr("Verbinden"); onClicked: p.find() }
        }
        Column {
            visible: !!p.base && !!p.info && p.info.setup; width: parent.width; spacing: 18
            T { width: parent.width; wrapMode: Text.Wrap; horizontalAlignment: Text.AlignHCenter; text: tr("Dieser Server ist noch nicht eingerichtet. Öffne ihn einmal im Browser.") }
        }
        Column {
            visible: !!p.base && !!p.info && !p.info.setup; width: parent.width; spacing: 18
            Field { id: name; width: parent.width; label: tr("Benutzername oder E-Mail"); onAccepted: word.input.forceActiveFocus() }
            Field { id: word; width: parent.width; label: tr("Passwort"); secret: true; onAccepted: p.login(name.text, word.text) }
            Pill { width: parent.width; solid: true; busy: p.busy; text: tr("Anmelden"); onClicked: p.login(name.text, word.text) }
            Pill { visible: !!p.info && !!p.info.demo; width: parent.width; busy: p.busy; text: tr("Demo ausprobieren"); onClicked: p.login(p.info.demo.username, p.info.demo.password) }
        }
        T { width: parent.width; visible: text !== ""; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.Wrap; color: "#ff8a80"; text: p.error }
        Pill { visible: !!p.base; width: parent.width; text: tr("Anderer Server"); onClicked: { p.base = ""; p.info = null; p.error = "" } }
        LanguageRow { width: parent.width }
    }
}
