export function initSearch(featureList, map) {
    const searchInput = document.getElementById('searchInput');
    const searchResults = document.getElementById('searchResults');

    if (!searchInput || !searchResults) return;

    searchInput.addEventListener('input', function () {
        const val = this.value.trim().toLowerCase();
        searchResults.innerHTML = '';

        if (!val) {
            searchResults.style.display = 'none';
            return;
        }

        const matches = featureList.filter(item => item.name.toLowerCase().includes(val));

        if (matches.length > 0) {
            searchResults.style.display = 'block';
            matches.slice(0, 8).forEach(item => {
                const div = document.createElement('div');
                div.textContent = item.name;
                div.onclick = () => {
                    if (item.layer.getBounds) {
                        map.fitBounds(item.layer.getBounds(), { maxZoom: 18 });
                    } else if (item.layer.getLatLng) {
                        map.setView(item.layer.getLatLng(), 18);
                    }
                    item.layer.openPopup();
                    searchResults.style.display = 'none';
                    searchInput.value = item.name;
                };
                searchResults.appendChild(div);
            });
        } else {
            searchResults.style.display = 'none';
        }
    });

    document.addEventListener('click', function (e) {
        if (!searchInput.contains(e.target) && !searchResults.contains(e.target)) {
            searchResults.style.display = 'none';
        }
    });
}