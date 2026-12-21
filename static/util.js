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

    "getAccessToken": function() {
      const parsedHash = new URLSearchParams(window.location.hash.substring(1));
      const accessToken = parsedHash.get("access_token");
      return accessToken;
    },

    "createOAuthButton": function(clientId, elementId, redirectLocation) {
      const initiateOAuthDiv = document.getElementById(elementId);
      const button = document.createElement("button");
      button.innerText = "Initiate OAuth";
      button.addEventListener("click", () => {
        window.location.href = this.oauthURI(clientId, redirectLocation);
      });
      initiateOAuthDiv.appendChild(button);
    },
    "clientId": "854834269816-846dbhdislm8v1f7t4479kkligliu33g.apps.googleusercontent.com",

    "htmlToNodes": function(html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      return template.content.childNodes.item(0);
    }
  };

}
