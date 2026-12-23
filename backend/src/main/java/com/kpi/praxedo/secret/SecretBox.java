package com.kpi.praxedo.secret;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.kpi.praxedo.config.AppProperties;

/**
 * Chiffre les valeurs secrètes (mots de passe des flows) avant qu'elles aillent en base.
 * Clé : variable d'environnement APP_SECRET_KEY si elle est donnée, sinon une clé aléatoire créée une fois
 * dans le dossier de données du backend (volume Docker : elle survit aux « docker compose up --build »).
 * Format stocké : « enc:v1:<base64(iv + texte chiffré AES-GCM)> ».
 */
@Component
public class SecretBox {

    public static final String PREFIX = "enc:v1:";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final SecretKeySpec key;

    public SecretBox(AppProperties props, @Value("${app.secret-key:}") String configured) {
        try {
            this.key = new SecretKeySpec(loadKey(props, configured), "AES");
        } catch (IOException | GeneralSecurityException e) {
            throw new IllegalStateException("Clé de chiffrement impossible à préparer", e);
        }
    }

    private static byte[] loadKey(AppProperties props, String configured) throws IOException, GeneralSecurityException {
        if (configured != null && !configured.isBlank()) {
            return MessageDigest.getInstance("SHA-256").digest(configured.getBytes(StandardCharsets.UTF_8));
        }
        String dir = props.dataDir() == null || props.dataDir().isBlank() ? "./data" : props.dataDir();
        Path file = Path.of(dir, "secret.key");
        if (Files.exists(file)) {
            return Base64.getDecoder().decode(Files.readString(file).trim());
        }
        byte[] k = new byte[32];
        RANDOM.nextBytes(k);
        Files.createDirectories(file.getParent());
        Files.writeString(file, Base64.getEncoder().encodeToString(k));
        try {
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException ignored) {
            // système de fichiers sans droits POSIX
        }
        return k;
    }

    public static boolean isEncrypted(String value) {
        return value != null && value.startsWith(PREFIX);
    }

    public String encrypt(String plain) {
        try {
            byte[] iv = new byte[12];
            RANDOM.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            byte[] enc = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[iv.length + enc.length];
            System.arraycopy(iv, 0, out, 0, iv.length);
            System.arraycopy(enc, 0, out, iv.length, enc.length);
            return PREFIX + Base64.getEncoder().encodeToString(out);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Chiffrement impossible", e);
        }
    }

    /** Déchiffre une valeur « enc:v1:... » ; une valeur en clair est rendue telle quelle. */
    public String decrypt(String value) {
        if (!isEncrypted(value)) {
            return value;
        }
        try {
            byte[] all = Base64.getDecoder().decode(value.substring(PREFIX.length()));
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, all, 0, 12));
            return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new IllegalStateException("Mot de passe chiffré illisible (clé de chiffrement changée ?)", e);
        }
    }
}
