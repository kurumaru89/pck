<?php
defined('BASEPATH') or exit('No direct script access allowed');

class ApiHelper
{
    protected $CI;
    protected $url_api;
    protected $api_key;

    public function __construct()
    {
        // Ambil instance CI dan URL API dari config
        $this->CI =& get_instance();
        $this->url_api = rtrim($this->CI->config->item('sso_server'), '/') . '/';
        $this->api_key = $this->CI->config->item('api_key');
    }

    /**
     * Kirim request PATCH ke endpoint API di server SSO
     * @param string $endpoint - Contoh: 'api/update_partial'
     * @param array $payload - Data yang ingin dikirim
     * @param array $headers - Header tambahan jika ada
     * @return array ['status_code' => ..., 'response' => ...]
     */

    public function get($endpoint, $params = [], $headers = [])
    {
        $full_url = $this->url_api . ltrim($endpoint, '/');

        // Auto-inject api_key untuk autentikasi SSO
        if (!empty($this->api_key)) {
            $params['api_key'] = $this->api_key;
        }

        // Tambahkan query string jika ada parameter
        if (!empty($params)) {
            $full_url .= '?' . http_build_query($params);
        }

        $ch = curl_init();

        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge([
            'Content-Type: application/json'
        ], $headers));

        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'response' => json_decode($response, true)
        ];
    }

    public function get2($endpoint, $params = [], $headers = [])
    {
        // Auto-inject api_key untuk autentikasi SSO
        if (!empty($this->api_key)) {
            $params['api_key'] = $this->api_key;
        }

        // Tambahkan query string jika ada parameter
        if (!empty($params)) {
            $endpoint .= '?' . http_build_query($params);
        }

        $ch = curl_init();

        curl_setopt($ch, CURLOPT_URL, $endpoint);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge([
            'Content-Type: application/json'
        ], $headers));

        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'response' => json_decode($response, true)
        ];
    }

    public function post($endpoint, $payload = [], $headers = [])
    {
        $full_url = $this->url_api . ltrim($endpoint, '/');

        // Auto-inject api_key untuk autentikasi SSO
        if (!empty($this->api_key)) {
            $payload['api_key'] = $this->api_key;
        }

        $ch = curl_init();

        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload));
        curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge([
            'Content-Type: application/json'
        ], $headers));

        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'response' => json_decode($response, true)
        ];
    }

    public function patch($endpoint, $payload = [], $headers = [])
    {
        $full_url = $this->url_api . ltrim($endpoint, '/');

        // Auto-inject api_key untuk autentikasi SSO
        if (!empty($this->api_key)) {
            $payload['api_key'] = $this->api_key;
        }

        $ch = curl_init();

        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_CUSTOMREQUEST, 'PATCH'); // method PATCH
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload));
        curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge([
            'Content-Type: application/json'
        ], $headers));

        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'response' => json_decode($response, true)
        ];
    }
    
    /**
     * Panggil endpoint introspection SSO (api/cek_token) dengan token Bearer
     * + API key. Mengganti pola lama `file_get_contents(?sso_token=)` agar
     * token tidak bocor di URL/access log.
     *
     * @param string $endpoint  Contoh: 'api/cek_token'
     * @param string $token     JWT SSO dari cookie sso_token
     * @return array ['status_code' => ..., 'curl_error' => ..., 'response' => ...]
     */
    public function introspect($endpoint, $token)
    {
        $full_url = $this->url_api . ltrim($endpoint, '/');

        $ch = curl_init();

        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 10);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
        curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge([
            'Authorization: Bearer ' . $token,
            'X-Api-Key: ' . $this->api_key,
            'Content-Type: application/json'
        ]));

        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curl_error = curl_error($ch);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'curl_error' => $curl_error,
            'response' => json_decode($response, true)
        ];
    }

    /**
     * Refresh token SSO (Tier 2). Panggil api/refresh_token dengan refresh
     * token dari cookie sso_refresh_token. SSO mengembalikan pasangan access
     * + refresh baru (rotasi) dan memvalidasi revocation/block.
     */
    public function refresh($refreshToken)
    {
        $full_url = $this->url_api . ltrim('api/refresh_token', '/');
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 10);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
            'refresh_token' => $refreshToken,
            'api_key'       => $this->api_key
        ]));
        curl_setopt($ch, CURLOPT_HTTPHEADER, [
            'Content-Type: application/json',
            'X-Api-Key: ' . $this->api_key
        ]);
        $response = curl_exec($ch);
        $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'status_code' => $http_code,
            'response'    => json_decode($response, true)
        ];
    }

    /**
     * Revoke/logout terpusat (Tier 2). Cabut semua token (access + refresh)
     * milik userid — dipakai saat logout dari app client.
     */
    public function revoke($userid, $reason = 'logout')
    {
        $full_url = $this->url_api . ltrim('api/revoke', '/');
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $full_url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 10);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
            'userid'  => $userid,
            'reason'  => $reason,
            'api_key' => $this->api_key
        ]));
        curl_setopt($ch, CURLOPT_HTTPHEADER, [
            'Content-Type: application/json',
            'X-Api-Key: ' . $this->api_key
        ]);
        curl_exec($ch);
        curl_close($ch);
        return true;
    }
}
