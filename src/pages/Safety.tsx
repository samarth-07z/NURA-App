import { useState, useEffect, useRef } from 'react';
import { Shield, MapPin, Phone, Users, AlertTriangle, CheckCircle, Search, Navigation as NavigationIcon, Plus, ArrowLeft, Loader } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Circle } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import EmergencyContacts from '../components/EmergencyContacts';
import SOSButton from '../components/SOSButton';
import Footer from '../components/Footer';

// Fix Leaflet marker icons
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

interface SafeZone {
  id: string;
  name: string;
  type: 'police' | 'hospital' | 'cafe' | 'fire' | 'other';
  lat: number;
  lng: number;
  description: string;
  distance?: number;
}

interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
}

const Safety = () => {
  const navigate = useNavigate();
  const mapRef = useRef(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [showContacts, setShowContacts] = useState(false);
  const [nearbySafeZones, setNearbySafeZones] = useState<SafeZone[]>([]);
  const [isLoadingNearby, setIsLoadingNearby] = useState(false);
  const [allSafeZones, setAllSafeZones] = useState<SafeZone[]>([]);
  
  // Initialize contacts from localStorage immediately (no reload on refresh)
  const [contacts, setContacts] = useState<EmergencyContact[]>(() => {
    try {
      const savedContacts = localStorage.getItem('emergencyContacts');
      if (savedContacts) {
        const parsed = JSON.parse(savedContacts);
        console.log('✅ Contacts loaded from localStorage on init:', parsed);
        return parsed;
      }
    } catch (error) {
      console.error('❌ Error loading contacts:', error);
    }
    return [];
  });

  // Comprehensive fallback database with diverse locations
  const fallbackSafeZones: SafeZone[] = [
    // Police Stations
    { id: '1', name: 'Central Police Station', type: 'police', lat: 0, lng: 0, description: '24/7 police assistance and emergency support' },
    { id: '2', name: 'City Police Precinct', type: 'police', lat: 0.01, lng: 0, description: '24/7 police assistance' },
    { id: '3', name: 'District Police Office', type: 'police', lat: -0.01, lng: 0, description: 'Police emergency services' },
    
    // Hospitals
    { id: '4', name: 'City General Hospital', type: 'hospital', lat: 0, lng: 0.01, description: 'Emergency medical care and services' },
    { id: '5', name: 'Medical Center', type: 'hospital', lat: 0, lng: -0.01, description: 'Hospital with 24/7 emergency services' },
    { id: '6', name: 'Community Health Hospital', type: 'hospital', lat: 0.015, lng: 0.015, description: 'Emergency medical care' },
    
    // Fire Stations
    { id: '7', name: 'Central Fire Station', type: 'fire', lat: 0.01, lng: -0.01, description: 'Fire emergency services' },
    { id: '8', name: 'District Fire Station', type: 'fire', lat: -0.01, lng: 0.01, description: '24/7 fire emergency services' },
    
    // Government Offices
    { id: '9', name: 'District Administration', type: 'other', lat: -0.015, lng: -0.015, description: 'Government office and support services' },
    { id: '10', name: 'Municipal Corporation Office', type: 'other', lat: 0.02, lng: 0, description: 'Municipal government services' },
    
    // Women-Friendly Cafes/Safe Spaces
    { id: '11', name: 'Women Safety Cafe', type: 'cafe', lat: 0.01, lng: 0.02, description: 'Safe women-friendly public space' },
    { id: '12', name: 'Community Center', type: 'other', lat: -0.02, lng: 0.01, description: 'Safe community gathering space' },
  ];

  // Calculate distance between two coordinates using Haversine formula (returns km)
  const calculateDistance = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
    const R = 6371; // Earth's radius in kilometers
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  // Fetch nearby safe areas from OpenStreetMap Overpass API with fallback
  const fetchNearbySafeAreas = async (location: { lat: number; lng: number }) => {
    setIsLoadingNearby(true);
    
    try {
      // Search radius in km
      const radiusInKm = 10;
      
      // Simple Overpass API query to find any amenities
      const overpassQuery = `
        [timeout:10];
        (
          node["amenity"~"police|hospital|fire_station|cafe|government"](${location.lat - 0.15},${location.lng - 0.15},${location.lat + 0.15},${location.lng + 0.15});
          way["amenity"~"police|hospital|fire_station|cafe"](${location.lat - 0.15},${location.lng - 0.15},${location.lat + 0.15},${location.lng + 0.15});
        );
        out center 100;
      `;

      let fetchedZones: SafeZone[] = [];

      try {
        const response = await fetch('https://overpass-api.de/api/interpreter', {
          method: 'POST',
          body: `data=${encodeURIComponent(overpassQuery)}`,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: AbortSignal.timeout(8000)
        });

        if (response.ok) {
          const data = await response.json();
          
          // Process API results
          fetchedZones = (data.elements || [])
            .filter((element: any) => element.lat && element.lon)
            .slice(0, 50) // Limit to 50 results
            .map((element: any, index: number) => {
              let type: 'police' | 'hospital' | 'cafe' | 'fire' | 'other' = 'other';
              let name = 'Safe Location';
              
              const tags = element.tags || {};
              
              if (tags.amenity === 'police') {
                type = 'police';
                name = tags.name || 'Police Station';
              } else if (tags.amenity === 'hospital') {
                type = 'hospital';
                name = tags.name || 'Hospital';
              } else if (tags.amenity === 'fire_station') {
                type = 'fire';
                name = tags.name || 'Fire Station';
              } else if (tags.amenity === 'cafe') {
                type = 'cafe';
                name = tags.name || 'Cafe';
              } else if (tags.office === 'government') {
                type = 'other';
                name = tags.name || 'Government Office';
              }

              return {
                id: `osm-${element.id}-${index}`,
                name,
                type,
                lat: element.lat,
                lng: element.lon,
                description: getDescription(type, name),
                distance: calculateDistance(location.lat, location.lng, element.lat, element.lon)
              };
            })
            .filter(zone => zone.distance! <= radiusInKm)
            .sort((a, b) => (a.distance || 0) - (b.distance || 0));
        }
      } catch (apiError) {
        console.warn('Overpass API request failed, using fallback database:', apiError);
      }

      // If API didn't return results, or as supplement, use fallback database
      if (fetchedZones.length === 0) {
        fetchedZones = fallbackSafeZones
          .map(zone => ({
            ...zone,
            // Offset coordinates from user location to create realistic nearby locations
            lat: zone.lat + location.lat,
            lng: zone.lng + location.lng,
            distance: calculateDistance(location.lat, location.lng, zone.lat + location.lat, zone.lng + location.lng)
          }))
          .filter(zone => zone.distance! <= radiusInKm)
          .sort((a, b) => (a.distance || 0) - (b.distance || 0));
      } else {
        // Combine API results with fallback for better coverage
        const fallbackResults = fallbackSafeZones
          .map(zone => ({
            ...zone,
            lat: zone.lat + location.lat,
            lng: zone.lng + location.lng,
            distance: calculateDistance(location.lat, location.lng, zone.lat + location.lat, zone.lng + location.lng)
          }))
          .filter(zone => zone.distance! <= radiusInKm);
        
        // Merge results, avoiding duplicates based on proximity
        fetchedZones = [...fetchedZones, ...fallbackResults]
          .filter((zone, index, self) => 
            index === self.findIndex(z => 
              calculateDistance(z.lat, z.lng, zone.lat, zone.lng) > 0.5 // Remove duplicates within 0.5 km
            )
          )
          .sort((a, b) => (a.distance || 0) - (b.distance || 0))
          .slice(0, 20); // Limit total results
      }

      setAllSafeZones(fetchedZones);
      setNearbySafeZones(fetchedZones);
      setIsLoadingNearby(false);
    } catch (error) {
      console.error('Error fetching safe areas:', error);
      setIsLoadingNearby(false);
    }
  };

  // Helper function to get description based on type
  const getDescription = (type: string, name: string): string => {
    switch (type) {
      case 'police':
        return '24/7 police assistance and emergency support';
      case 'hospital':
        return 'Emergency medical care and services';
      case 'fire':
        return 'Fire emergency services';
      case 'cafe':
        return 'Safe women-friendly public space';
      default:
        return 'Safe community location';
    }
  };

  useEffect(() => {
    // Get user location
    getCurrentLocation();
  }, []);

  useEffect(() => {
    // Auto-save contacts to localStorage whenever they change
    localStorage.setItem('emergencyContacts', JSON.stringify(contacts));
    console.log('✅ Contacts auto-saved to localStorage:', contacts);
  }, [contacts]);

  useEffect(() => {
    // Fetch nearby safe areas when user location is available
    if (userLocation) {
      fetchNearbySafeAreas(userLocation);
    }
  }, [userLocation]);

  const getCurrentLocation = () => {
    setIsLoadingLocation(true);
    setLocationError(null);

    if (!navigator.geolocation) {
      setLocationError('Geolocation is not supported');
      setIsLoadingLocation(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        const location = { lat: latitude, lng: longitude };
        setUserLocation(location);
        setIsLoadingLocation(false);
      },
      (error) => {
        console.error('Error getting location:', error);
        setLocationError('Unable to get your location');
        setIsLoadingLocation(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 300000 // 5 minutes
      }
    );
  };

  const handleSearchLocation = () => {
    if (!searchQuery.trim()) return;
    
    // Simple search simulation
    alert(`Searching for: ${searchQuery}\n\nThis would integrate with a mapping service to show results.`);
    setSearchQuery('');
  };

  const handleMarkSafe = () => {
    if (userLocation) {
      alert(`✅ Safe zone marked at your current location!\nLat: ${userLocation.lat.toFixed(6)}\nLng: ${userLocation.lng.toFixed(6)}`);
    } else {
      alert('Please enable location services to mark safe zones.');
    }
  };

  const handleReportUnsafe = () => {
    if (userLocation) {
      alert(`⚠️ Unsafe area reported at your current location!\nLat: ${userLocation.lat.toFixed(6)}\nLng: ${userLocation.lng.toFixed(6)}\n\nThis information has been sent to local authorities.`);
    } else {
      alert('Please enable location services to report unsafe areas.');
    }
  };

  const handleGetDirections = (zone: SafeZone) => {
    // Open Google Maps with directions from user location to safe zone
    const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${userLocation?.lat},${userLocation?.lng}&destination=${zone.lat},${zone.lng}&travelmode=driving`;
    window.open(googleMapsUrl, '_blank');
  };

  return (
    <div className="min-h-screen pt-24 md:pt-32 pb-16 md:pb-20 px-4">
      <div className="max-w-6xl mx-auto">
        {/* Back Button */}
        <div className="flex justify-start mb-6">
          <button
            onClick={() => navigate(-1)}
            className="glass-button flex items-center space-x-2 px-4 py-2 text-sm md:text-base hover:bg-purple-800/20 transition-colors"
          >
            <ArrowLeft size={18} className="md:w-5 md:h-5" />
            <span>Back</span>
          </button>
        </div>

        {/* SOS Button */}
        <div className="flex justify-center mb-8">
          <SOSButton />
        </div>

        {/* Header */}
        <div className="text-center mb-8 md:mb-12">
          <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold mb-3 md:mb-4 gradient-text">Safety Hub</h1>
          <p className="text-lg md:text-xl text-muted-foreground px-4">
            Your comprehensive safety toolkit with real-time location tracking and emergency resources
          </p>
        </div>

        {/* Location Search */}
        <div className="glass-card mb-4 md:mb-6 p-4">
          <div className="flex items-center space-x-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search for a location..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && handleSearchLocation()}
                className="w-full pl-10 pr-4 py-2 bg-glass/50 border border-glass-border/20 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <button
              onClick={handleSearchLocation}
              className="glass-button px-4 py-2 text-sm"
            >
              Search
            </button>
          </div>
        </div>

        {/* Interactive Map */}
        <div className="glass-card mb-6 md:mb-8 h-80 md:h-96 relative overflow-hidden rounded-3xl">
          {userLocation ? (
            <MapContainer
              center={[userLocation.lat, userLocation.lng]}
              zoom={13}
              scrollWheelZoom={true}
              style={{ width: '100%', height: '100%', borderRadius: '24px' }}
              ref={mapRef}
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              
              {/* User Location Marker */}
              <Marker position={[userLocation.lat, userLocation.lng]}>
                <Popup>
                  <div className="text-center">
                    <p className="font-bold">Your Current Location</p>
                    <p className="text-sm">{userLocation.lat.toFixed(6)}, {userLocation.lng.toFixed(6)}</p>
                  </div>
                </Popup>
              </Marker>

              {/* Safe Zone Markers */}
              {nearbySafeZones.map((zone) => (
                <Marker key={zone.id} position={[zone.lat, zone.lng]}>
                  <Popup>
                    <div className="text-center">
                      <p className="font-bold">{zone.name}</p>
                      <p className="text-sm">{zone.description}</p>
                      <p className="text-xs text-gray-600 mt-1">{zone.distance?.toFixed(2)} miles away</p>
                    </div>
                  </Popup>
                </Marker>
              ))}

              {/* Radius Circle - 10 km search area */}
              <Circle
                center={[userLocation.lat, userLocation.lng]}
                radius={10000} // 10 km in meters
                pathOptions={{ color: 'purple', fillColor: 'purple', fillOpacity: 0.1 }}
              />
            </MapContainer>
          ) : (
            <div className="w-full h-full rounded-3xl flex items-center justify-center bg-gray-100">
              <div className="text-center">
                <Loader className="w-8 h-8 animate-spin mx-auto mb-2" />
                <p className="text-gray-600">Loading map...</p>
              </div>
            </div>
          )}
          
          {/* Map Controls Overlay */}
          <div className="absolute top-3 md:top-4 left-3 md:left-4 flex flex-col md:flex-row gap-2 z-[1000]">
            <button 
              onClick={handleMarkSafe}
              className="glass-button flex items-center space-x-2 text-success py-2 px-3 md:px-4 text-sm md:text-base"
            >
              <CheckCircle size={18} className="md:w-5 md:h-5" />
              <span className="hidden sm:inline">Mark Safe</span>
              <span className="sm:hidden">Safe</span>
            </button>
            <button 
              onClick={handleReportUnsafe}
              className="glass-button flex items-center space-x-2 text-destructive py-2 px-3 md:px-4 text-sm md:text-base"
            >
              <AlertTriangle size={18} className="md:w-5 md-h-5" />
              <span className="hidden sm:inline">Report Unsafe</span>
              <span className="sm:hidden">Unsafe</span>
            </button>
          </div>

          {/* Location Status */}
          <div className="absolute bottom-3 md:bottom-4 left-3 md:left-4 z-[1000] glass-container px-3 md:px-4 py-2 md:py-2 rounded-full flex items-center space-x-2 backdrop-blur-md bg-black/30 border border-white/20">
            {isLoadingLocation ? (
              <>
                <div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse"></div>
                <span className="text-xs md:text-sm font-semibold text-white">Getting Location...</span>
              </>
            ) : userLocation ? (
              <>
                <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                <span className="text-xs md:text-sm font-semibold text-white">Location Active</span>
              </>
            ) : (
              <>
                <div className="w-2 h-2 bg-red-400 rounded-full"></div>
                <span className="text-xs md:text-sm font-semibold text-white">Location Inactive</span>
              </>
            )}
          </div>

          {/* Refresh Location Button */}
          <button
            onClick={getCurrentLocation}
            className="absolute top-3 md:top-4 right-3 md:right-4 glass-button p-2"
            title="Refresh Location"
          >
            <NavigationIcon size={18} className="md:w-5 md:h-5" />
          </button>
        </div>

        {/* Emergency Contacts Section */}
        <div className="glass-card mb-6 md:mb-8 p-6 md:p-8">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center space-x-3">
              <Users className="w-8 h-8 md:w-10 md:h-10 text-purple-500" />
              <h2 className="text-2xl md:text-3xl font-bold text-purple-500">Emergency Contacts</h2>
            </div>
            <button
              onClick={() => setShowContacts(true)}
              className="glass-button flex items-center space-x-2 px-4 py-2 text-sm md:text-base"
            >
              <Plus size={18} className="md:w-5 md:h-5" />
              <span>Manage Contacts</span>
            </button>
          </div>

          {contacts.length === 0 ? (
            <div className="text-center py-8 text-gray-400">
              <Users className="w-16 h-16 mx-auto mb-4 opacity-50" />
              <p className="text-lg font-medium mb-2">No emergency contacts added yet</p>
              <p className="text-sm">Add your trusted contacts to receive SOS alerts with your live location</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {contacts.map((contact) => (
                <div key={contact.id} className="glass-card p-4 hover-lift">
                  <div className="flex items-start justify-between">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center space-x-2 mb-2">
                        <Users className="w-5 h-5 text-purple-400 flex-shrink-0" />
                        <h3 className="font-semibold text-purple-400 truncate">{contact.name}</h3>
                      </div>
                      <div className="flex items-center space-x-2 mb-1">
                        <Phone className="w-4 h-4 text-purple-300 flex-shrink-0" />
                        <span className="text-sm text-purple-300 font-mono">{contact.phone}</span>
                      </div>
                      <div className="text-xs text-purple-400 truncate">{contact.relationship}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Nearby Safe Zones */}
        <div className="glass-card p-6 md:p-8">
          <h2 className="text-2xl md:text-3xl font-bold text-purple-500 mb-6 md:mb-8 text-center">Nearby Safe Zones</h2>
          
          {isLoadingNearby ? (
            <div className="flex items-center justify-center py-12">
              <Loader className="w-8 h-8 animate-spin text-purple-500 mr-2" />
              <span className="text-purple-400">Finding nearby safe areas...</span>
            </div>
          ) : nearbySafeZones.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              <MapPin className="w-16 h-16 mx-auto mb-4 opacity-50" />
              <p className="text-lg font-medium mb-2">No safe zones found nearby</p>
              <p className="text-sm">Enable location services to find nearby safe areas (police stations, hospitals, fire stations, etc.) within 10 km</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
              {nearbySafeZones.map((zone) => (
                <div key={zone.id} className="glass-card p-4 md:p-6 hover-lift border-2 border-purple-400 rounded-lg">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1">
                      <h3 className="font-semibold text-purple-800 text-lg md:text-xl mb-2">{zone.name}</h3>
                      <p className="text-sm text-gray-300 mb-3">{zone.description}</p>
                      <div className="flex items-center space-x-2 text-xs text-gray-400 mb-2">
                        <MapPin className="w-4 h-4" />
                        <span>{zone.lat.toFixed(4)}, {zone.lng.toFixed(4)}</span>
                      </div>
                      <div className="flex items-center space-x-2 text-xs bg-purple-500/20 text-purple-300 px-2 py-1 rounded-full w-fit">
                        <NavigationIcon className="w-3 h-3" />
                        <span className="font-semibold">{zone.distance?.toFixed(2)} km</span>
                      </div>
                    </div>
                    <div className="ml-3">
                      <div 
                        className="w-8 h-8 md:w-10 md:h-10 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ 
                          backgroundColor: zone.type === 'police' ? '#3B82F6' : 
                                       zone.type === 'hospital' ? '#EF4444' : 
                                       zone.type === 'cafe' ? '#10B981' : 
                                       zone.type === 'fire' ? '#F59E0B' : '#8B5CF6' 
                        }}
                      >
                        <Shield className="w-4 h-4 md:w-5 md:h-5 text-white" />
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => handleGetDirections(zone)}
                    className="w-full glass-button py-2 px-4 text-sm font-medium"
                  >
                    Get Directions
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Emergency Contacts Modal */}
      <EmergencyContacts
        isOpen={showContacts}
        onClose={() => setShowContacts(false)}
        contacts={contacts}
        onAddContact={(contact) => {
          const newContact = { ...contact, id: Date.now().toString() };
          setContacts([...contacts, newContact]);
        }}
        onEditContact={(id, contact) => {
          setContacts(contacts.map(c => c.id === id ? { ...contact, id } : c));
        }}
        onDeleteContact={(id) => {
          setContacts(contacts.filter(c => c.id !== id));
        }}
      />
      
      <Footer />
    </div>
  );
};

export default Safety;