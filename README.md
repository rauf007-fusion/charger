# Open charger finder

A small web app that finds the nearest Tesla Superchargers any electric car can use, with directions in Google Maps, Waze or Apple Maps.

Add a destination and it shows only the chargers ahead on that route, with the extra minutes each one adds. Routes come from the FOSSGIS OpenStreetMap routing server.

It is plain HTML, CSS and JavaScript with no build step. The map uses a bundled copy of Leaflet with OpenStreetMap tiles. The charger list is loaded live from [supercharge.info](https://supercharge.info), and typed places are looked up with OpenStreetMap's Nominatim.

Not made by or connected to Tesla.
