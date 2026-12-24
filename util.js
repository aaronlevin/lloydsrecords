function importUtils() {
  return {
    /*
     * @param {Number} GoogleDateValue - Days passed since dec 30 1899, time in fraction
     * @returns {Date object} - javascript date object
     *
     */
    "ValueToDate": function(GoogleDateValue) {
      return new Date(new Date(1899,11,30+Math.floor(GoogleDateValue),0,0,0,0).getTime()+(GoogleDateValue%1)*86400000) ;
    },

    /**
     * @param {Date object} - javascript date object{Number} 
     * @returns {Number} GoogleDateValue - Days passed since dec 30 1899, time in fraction
     *
     */
    "DateToValue": function(date) {
      return 25569 + (date.getTime()-date.getTimezoneOffset()*60000)/86400000 ;
    },

    // ranges: a sheet name or A1 range ("sales", "sales!Q:Q"), or an array of them;
    // the response has one valueRanges entry per range, in order
    "handleSpreadsheet": function(spreadsheetId, ranges, clientId, accessToken) {
      const rangeParams = [].concat(ranges)
        .map((range) => 'ranges=' + encodeURIComponent(range))
        .join('&');
      const requestUri =
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?` +
        rangeParams +
        '&valueRenderOption=UNFORMATTED_VALUE';

      const request = new Request(requestUri, {
        "method": "GET",
        "headers": { "Authorization": `Bearer ${accessToken}` }
      });

      const promise =
        window.fetch(request)
        .then((response) => {
          if(!response.ok) {
            const error = new Error(`Sheets API request failed (HTTP ${response.status})`);
            error.status = response.status;
            throw error;
          }
          return response.json();
        });

      return(promise);
    },

    "oauthURI": function(clientId, redirectLocation) {
      const clientIdEncoded = encodeURIComponent(clientId);
      const redirectUri = encodeURIComponent(`${window.location.origin}/${redirectLocation}`);
      const scope = encodeURIComponent('https://www.googleapis.com/auth/spreadsheets.readonly');
      const oAuthUri = "https://accounts.google.com/o/oauth2/v2/auth?" + `client_id=${clientIdEncoded}` + `&redirect_uri=${redirectUri}` + `&scope=${scope}` + "&response_type=token";

      return oAuthUri;
    },

    /**
     * The Google sign-in, shared by the pages that read spreadsheets. It lasts an hour.
     * Keep it for this browser tab, and take it out of the address bar so it isn't
     * bookmarked or shared.
     * @param {String} page - path of the page to come back to after signing in
     */
    "session": function(page) {
      const returnKey = `${page}-return`;
      return {
        // the access token, or null if a sign-in is needed
        load: () => {
          const params = new URLSearchParams(window.location.hash.substring(1));
          if(params.has("access_token")) {
            const expires = Date.now() + Number(params.get("expires_in") || 3600) * 1000;
            sessionStorage.setItem("google-token", JSON.stringify({ token: params.get("access_token"), expires }));
            const returnTo = sessionStorage.getItem(returnKey) || "";
            history.replaceState(null, "", window.location.pathname + returnTo);
          }
          const saved = JSON.parse(sessionStorage.getItem("google-token") || "null");
          return saved !== null && saved.expires > Date.now() ? saved.token : null;
        },
        signIn: () => {
          sessionStorage.setItem(returnKey, window.location.hash);
          window.location.href = this.oauthURI(this.clientId, page);
        },
        clear: () => sessionStorage.removeItem("google-token")
      };
    },

    "el": function(tag, className, ...children) {
      const node = document.createElement(tag);
      if(className) {
        node.className = className;
      }
      node.append(...children);
      return node;
    },

    "button": function(text, onClick) {
      const node = this.el("button", "", text);
      node.type = "button";
      node.addEventListener("click", onClick);
      return node;
    },

    "clientId": "854834269816-846dbhdislm8v1f7t4479kkligliu33g.apps.googleusercontent.com"
  };

}
