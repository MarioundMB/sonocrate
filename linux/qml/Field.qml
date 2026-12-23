import QtQuick 2.15
Column {
    id: f
    property alias label: name.text
    property alias text: input.text
    property alias input: input
    property bool secret: false
    signal accepted()
    spacing: 8
    T { id: name; font.pixelSize: 14; font.bold: true; visible: text !== "" }
    Rectangle {
        width: parent.width; height: 48; radius: 6; color: app.panel; border.color: input.activeFocus ? "#fff" : "#7c7c7c"
        TextInput {
            id: input
            anchors.fill: parent; anchors.leftMargin: 14; anchors.rightMargin: 14
            verticalAlignment: TextInput.AlignVCenter; clip: true; selectByMouse: true
            color: "#fff"; font.pixelSize: 16; selectionColor: app.accent; selectedTextColor: app.ink
            echoMode: f.secret ? TextInput.Password : TextInput.Normal
            inputMethodHints: f.secret ? Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase : Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText
            onAccepted: f.accepted()
            Accessible.role: Accessible.EditableText
            Accessible.name: name.text
        }
    }
}
