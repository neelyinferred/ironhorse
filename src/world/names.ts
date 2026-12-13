const valley = [
  'Ashford', 'Millbrook', 'Harrowgate', 'Kingsferry', 'Pembrook', 'Fairhaven', 'Oakvale', "Brandt's Crossing",
  'Copper Hollow', 'Wexley', 'Granton', 'Merriwell', 'Thornbury', 'Cobble Hill', 'Stillwater', 'Redbank',
  'Hollins', 'Easton Forge', 'Bellmont', 'Tillman', "Sawyer's Mill", 'New Harlan', 'Elk Run', 'Calder',
];
const ridge = [
  'Granite Gap', 'Summitville', 'Ironton', 'Cold Spring', 'Larchmont', 'Pike Hollow', 'Blackrock', 'Eagle Pass',
  'Carver', 'Highgate', 'Stonebridge', 'Marlow', 'Quarry Bend', 'Westfield', 'Hemlock', 'Rutherford',
  'Silver Creek', 'Brighton Flats', 'Dunmore', 'Alder Falls',
];
const coast = [
  'Port Avery', 'Saltmarsh', 'Gull Harbor', 'Brineford', 'Kittering', 'Northcove', 'Wrenhaven', 'Capeton',
  "Mariner's Rest", 'Fallow Point', 'Seabrook', 'Ostend', 'Driftwood', 'Halyard', 'Lantern Bay', 'Pelham',
  'Whitby Cross', 'Clamshell', 'Barnacle Hill', 'Tidewater',
];
const lakes = [
  'Loon Lake', 'Mirror Falls', 'Birchwood', 'Two Lakes', 'Pinecrest', 'Otterburn', 'Heron Bay', 'Clearwater',
  'Maplewood', 'Fernhill', 'Kettle Pond', 'Rushmere', 'Linden', 'Willowdale', 'Bluewater', 'Grebe Point',
  'Elmsford', 'Cranmoor', 'Shady Shore', 'Islay',
];

export const NAMES = { valley, ridge, coast, lakes, custom: [...valley, ...ridge, ...coast, ...lakes] };
