# Open charger finder

A small web app that finds the nearest Tesla Superchargers any electric car can use, with directions in Google Maps, Waze or Apple Maps.

Add a destination and it shows only the chargers ahead on that route, with the extra minutes each one adds. Routes come from the FOSSGIS OpenStreetMap routing server. It also shows the way off the route and back for each charger.

Live traffic is optional and uses TomTom. Each person adds their own TomTom key in the app, where it stays on their device. Never put a key in this repository.

It is plain HTML, CSS and JavaScript with no build step. Blue marks on the map are open to any car and red ones are for Tesla cars only. The map uses a bundled copy of Leaflet with OpenStreetMap tiles. The charger list is loaded live from [supercharge.info](https://supercharge.info), peak and off-peak prices come from [Niek/tesla-superchargers](https://github.com/Niek/tesla-superchargers) (a volunteer's list of what the Tesla app shows), and typed places are looked up with OpenStreetMap's Nominatim.

Not made by or connected to Tesla.
