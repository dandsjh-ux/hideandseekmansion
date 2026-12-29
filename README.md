# Hide and Seek Mansion

A hide and seek game for a class on the same Wi-Fi. Players walk around a large 3D house, hide in the furniture, and use English clues to work out which place in the house is meant. One Windows computer runs the game. Everyone else joins in a web browser, with nothing to install.

## Start a game

1. Download [HideAndSeekMansion.exe](https://github.com/dandsjh-ux/hideandseekmansion/raw/main/HideAndSeekMansion.exe) to a Windows 10 or 11 computer and open it. Windows may say it does not recognise the app, because the file is not signed. Choose **More info**, then **Run anyway**.
2. If Windows asks about the firewall, choose **Allow**. Tablets cannot join without this.
3. The host screen opens in the browser. Players join the same Wi-Fi, then scan the code or type the address shown.
4. Choose who is a hider, who is a seeker and who watches, then press **Start the round**.

It does not need the internet once the file is on the computer.

## How a round works

- Hiders get time to hide while the seekers' screens are covered. Near a hiding place, tap the button or press **E**. A hidden player sees out through a narrow gap.
- Every 30 seconds (or as the host chooses) a clue describes where one person is, such as "Someone is hiding in a place where you wash clothes." That hider is warned, and should move. A place cannot be used again by the same player for 45 seconds.
- Seekers look inside places, or touch a hider who is moving. Seekers run faster than hiders.
- Seekers win if they find everyone. Hiders win if anyone is still hidden when time runs out.
- At the end, everyone can review what each clue meant.

There are 58 hiding places. The map button shows a floor plan with every room named.

| | Tablet | Computer |
|---|---|---|
| Walk | Left thumb | W A S D |
| Look around | Right thumb | Mouse |
| Hide, look inside, come out | Big button | E |
| Map | Map button | M |

## If a tablet cannot join

- Check it is on the same Wi-Fi as the computer, not on mobile data.
- Some school and guest networks stop devices from seeing each other. Turn on **Mobile hotspot** in Windows settings, connect the tablets to it, and use the new address on the host screen.
- If the firewall question was answered with Cancel, open **Allow an app through Windows Firewall** and tick Hide and Seek Mansion.
- If the picture is slow, tap **Fine picture** to change it to **Fast picture**. Tablets start on Fast.

## Changing the game

The clues, hiding places and room descriptions are in `web/spots.json`. The game is in `web/`, and the host program is `server/Host.cs`. Build the .exe with `node server/build.mjs`, which uses the C# compiler already in Windows.

Tests are in `tools/`. `rules.mjs` plays rounds against the .exe and checks every rule. The others use a real browser. Test hosts should use `--headless --bind 127.0.0.1 --token test`.

The house comes from [mansionhome2912](https://github.com/dandsjh-ux/mansionhome2912). It uses three.js (MIT licence, in `web/vendor`).
