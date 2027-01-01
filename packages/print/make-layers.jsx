// Adobe Illustrator script. Open the SVG first, then File > Scripts > Other Script and pick this file.
// It turns the named groups of the map into named layers. Map parts stay as named groups inside "Area map".
(function () {
  if (!app.documents.length) {
    alert('Open the SVG file first.');
    return;
  }
  var doc = app.activeDocument,
    base = doc.layers[0],
    box = base,
    i,
    list = [];
  while (box.pageItems.length === 1 && box.pageItems[0].typename === 'GroupItem') box = box.pageItems[0];
  function plain(s) {
    return s
      .replace(/_x([0-9A-Fa-f]+)_/g, function (m, h) {
        return String.fromCharCode(parseInt(h, 16));
      })
      .replace(/_\d+_$/, '');
  }
  function names(g) {
    for (var k = 0; k < g.groupItems.length; k++) {
      var c = g.groupItems[k];
      if (c.name) c.name = plain(c.name);
      names(c);
    }
  }
  for (i = 0; i < box.groupItems.length; i++)
    if (box.groupItems[i].parent === box && box.groupItems[i].name) list.push(box.groupItems[i]);
  if (!list.length) {
    alert('No named groups were found, so nothing was changed.');
    return;
  }
  for (i = list.length - 1; i >= 0; i--) {
    var layer = doc.layers.add();
    layer.name = plain(list[i].name);
    names(list[i]);
    list[i].move(layer, ElementPlacement.PLACEATEND);
  }
  base.name = 'Sheet background';
  alert(list.length + ' layers made.');
})();
